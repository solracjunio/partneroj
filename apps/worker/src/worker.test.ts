import {
  ballots,
  ballotVoters,
  castVote,
  CHALLENGE_CLEANUP_CRON,
  changeRole,
  createChallenge,
  createEmergencyInvite,
  hashToken,
  listFeed,
  members,
  openEntryBallot,
  queues,
  type PgBoss,
  startJobQueue,
  STALE_CHALLENGE_DAYS,
  webauthnChallenges,
} from "@partneroj/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { PushSender } from "./deliver.js";
import { startWorker } from "./worker.js";
import {
  seed,
  spend,
  startWorkerTest,
  subscribedPhone,
  type WorkerTest,
} from "./testing.js";

let w: WorkerTest;
let worker: PgBoss;
const send = vi.fn<PushSender>(() => Promise.resolve(201));
const log = vi.fn<(line: string) => void>();

beforeAll(async () => {
  w = await startWorkerTest();
  // The worker's own pg-boss, as in production: it runs the jobs.
  worker = await startJobQueue(w.app.connectionString);
  await startWorker({ db: w.app.db, boss: worker, send, log });
});
afterAll(async () => {
  await worker?.stop({ graceful: false });
  await w?.stop();
});

describe("the worker", () => {
  it("announces a role change to the other live phones in the same partnership", async () => {
    const s = await seed(w);
    const other = await seed(w);
    const [eva] = await w.t.db
      .insert(members)
      .values({ partnershipId: s.partnershipId, name: "Eva", role: "partner" })
      .returning({ id: members.id });
    const promoted = await subscribedPhone(w, eva!.id);
    const reader = await subscribedPhone(w, s.leo);
    const revoked = await subscribedPhone(w, s.maria);
    await subscribedPhone(w, s.joao);
    await subscribedPhone(w, other.leo);
    await w.t.db.$client.query(
      "UPDATE sessions SET revoked_at = now() WHERE id = $1",
      [revoked.sessionId],
    );

    await expect(
      changeRole(w.app.db, w.boss, {
        partnershipId: s.partnershipId,
        actorId: s.joao,
        memberId: eva!.id,
        role: "admin",
      }),
    ).resolves.toBe("changed");
    const { rows } = await listFeed(w.app.db, {
      partnershipId: s.partnershipId,
      memberId: s.leo,
      limit: 5,
    });
    const activity = rows.find((row) => row.action === "member_promoted")!;
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2), {
      timeout: 5_000,
    });
    expect(send.mock.calls.map(([target]) => target.endpoint).sort()).toEqual(
      [promoted.endpoint, reader.endpoint].sort(),
    );
    for (const [, payload] of send.mock.calls) {
      expect(JSON.parse(payload)).toEqual({
        title: "Um papel na sociedade mudou.",
        body: "Toque para ver em Atividades.",
        tag: activity.id,
        url: "/atividades",
      });
    }
  }, 10_000);

  it("announces emergency admin creation only to live phones of that partnership", async () => {
    const s = await seed(w);
    const other = await seed(w);
    const admin = await subscribedPhone(w, s.maria);
    const reader = await subscribedPhone(w, s.leo);
    const revoked = await subscribedPhone(w, s.joao);
    await subscribedPhone(w, other.leo);
    await w.t.db.$client.query(
      "UPDATE sessions SET revoked_at = now() WHERE id = $1",
      [revoked.sessionId],
    );

    const { memberId } = await createEmergencyInvite(w.app.db, w.boss, {
      partnershipId: s.partnershipId,
      name: "Eva",
    });
    const { rows } = await listFeed(w.app.db, {
      ...s,
      memberId: s.leo,
      limit: 5,
    });
    const activity = rows.find((row) => row.targetMember?.id === memberId)!;
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2), {
      timeout: 10_000,
    });
    expect(send.mock.calls.map(([target]) => target.endpoint).sort()).toEqual(
      [admin.endpoint, reader.endpoint].sort(),
    );
    for (const [, payload] of send.mock.calls) {
      expect(JSON.parse(payload)).toMatchObject({
        tag: activity.id,
        url: "/atividades",
      });
      expect(payload).not.toContain("Eva");
    }
  });

  it("tells the other phones about an entry within seconds", async () => {
    const s = await seed(w);
    const maria = await subscribedPhone(w, s.maria);
    const leo = await subscribedPhone(w, s.leo);
    const started = Date.now();

    const entry = await spend(w, s);

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2), {
      timeout: 10_000,
      interval: 100,
    });
    // The plan's goal is under 10 s to the phone; the queue's part of it,
    // two polls of a second each, must stay well below.
    expect(Date.now() - started).toBeLessThan(5_000);
    const endpoints = send.mock.calls.map(([target]) => target.endpoint);
    expect(endpoints.sort()).toEqual([maria.endpoint, leo.endpoint].sort());
    const [, payload] = send.mock.calls[0]!;
    expect(JSON.parse(payload)).toMatchObject({ tag: entry.id });

    // One line per job, to docker logs: ids and results, never the
    // amount or the names.
    const lines = log.mock.calls.map(([line]) => line);
    expect(lines).toContainEqual(
      expect.stringMatching(
        new RegExp(`^${queues.pushDelivery} \\S+: sent \\(201\\)$`),
      ),
    );
    for (const line of lines) expect(line).not.toMatch(/1\.200|João|cimento/);
  });

  // A retry waits pg-boss's backoff (a few seconds), so these get longer.
  it("logs a failed try with the push service's status, then the retry that worked", async () => {
    const s = await seed(w);
    await subscribedPhone(w, s.maria);
    send
      .mockImplementationOnce(() => Promise.resolve(503))
      .mockImplementation(() => Promise.resolve(201));

    await spend(w, s);

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2), {
      timeout: 20_000,
      interval: 200,
    });
    await vi.waitFor(() => {
      const lines = log.mock.calls.map(([line]) => line);
      expect(lines).toContainEqual(
        expect.stringMatching(
          new RegExp(
            `^${queues.pushDelivery} \\S+: try 1 failed: push service answered 503$`,
          ),
        ),
      );
      expect(lines).toContainEqual(
        expect.stringMatching(
          new RegExp(`^${queues.pushDelivery} \\S+: sent \\(201\\)$`),
        ),
      );
    });
  }, 30_000);

  it("logs a network failure by its code, never its message", async () => {
    // A network error's message can hold the endpoint, a secret URL: who
    // knows it can push to that phone.
    const s = await seed(w);
    const maria = await subscribedPhone(w, s.maria);
    send
      .mockImplementationOnce(() =>
        Promise.reject(
          Object.assign(new Error(`connect ECONNRESET ${maria.endpoint}`), {
            code: "ECONNRESET",
          }),
        ),
      )
      .mockImplementation(() => Promise.resolve(201));

    await spend(w, s);

    await vi.waitFor(
      () => {
        const lines = log.mock.calls.map(([line]) => line);
        expect(lines).toContainEqual(
          expect.stringMatching(/: try 1 failed: ECONNRESET$/),
        );
      },
      { timeout: 20_000, interval: 200 },
    );
    for (const [line] of log.mock.calls) {
      expect(line).not.toContain(maria.endpoint);
      expect(line).not.toContain("fcm.googleapis.com");
    }

    // Wait for the retry too: otherwise it lands a few seconds later, inside
    // another test, and counts as one of that test's pushes.
    await vi.waitFor(
      () =>
        expect(
          send.mock.calls.filter(
            ([target]) => target.endpoint === maria.endpoint,
          ),
        ).toHaveLength(2),
      { timeout: 20_000, interval: 200 },
    );
  }, 45_000);

  it("schedules the cleanup of old challenges once a day, in UTC", async () => {
    const schedules = await worker.getSchedules(queues.challengeCleanup);
    expect(schedules).toHaveLength(1);
    expect(schedules[0]).toMatchObject({
      cron: CHALLENGE_CLEANUP_CRON,
      timezone: "UTC",
    });
  });

  it("removes the old challenges when the daily job runs", async () => {
    const challenge = await createChallenge(w.app.db, { purpose: "login" });
    const row = eq(webauthnChallenges.challengeHash, hashToken(challenge));
    await w.t.db
      .update(webauthnChallenges)
      .set({
        createdAt: sql`now() - make_interval(days => ${STALE_CHALLENGE_DAYS}, hours => 2)`,
        expiresAt: sql`now() - make_interval(days => ${STALE_CHALLENGE_DAYS}, hours => 1)`,
      })
      .where(row);

    // What the schedule sends each day, sent now.
    await w.boss.send(queues.challengeCleanup, {});

    await vi.waitFor(
      async () => {
        expect(
          await w.t.db.select().from(webauthnChallenges).where(row),
        ).toEqual([]);
      },
      { timeout: 10_000, interval: 100 },
    );
    await vi.waitFor(() => {
      const lines = log.mock.calls.map(([line]) => line);
      expect(lines).toContainEqual(
        expect.stringMatching(
          new RegExp(`^${queues.challengeCleanup} \\S+: 1 removed$`),
        ),
      );
    });
  });

  it("delivers ballot opened push to other phones and reschedules early reminder and close jobs", async () => {
    send.mockClear();
    log.mockClear();
    const s = await seed(w);
    const joao = await subscribedPhone(w, s.joao);
    const maria = await subscribedPhone(w, s.maria);
    const leo = await subscribedPhone(w, s.leo);
    const entry = await spend(w, s);

    // Wait for the entry notification to drain, then clear mocks.
    await vi.waitFor(
      () =>
        expect(
          send.mock.calls.filter(
            ([, payload]) =>
              (JSON.parse(payload) as { tag?: string }).tag === entry.id,
          ),
        ).toHaveLength(2),
      { timeout: 10_000, interval: 100 },
    );
    send.mockClear();
    log.mockClear();

    const opened = await openEntryBallot(
      w.app.db,
      w.boss,
      { memberId: s.maria, partnershipId: s.partnershipId },
      {
        entryId: entry.id,
        reason: "Motivo secreto 987",
        proposal: { kind: "archive" },
      },
    );

    // Only this ballot's pushes: a late one from elsewhere does not count.
    const ballotPushes = () =>
      send.mock.calls.filter(
        ([, payload]) =>
          (JSON.parse(payload) as { tag?: string }).tag === opened.ballotId,
      );

    // Opening push reaches João and Leo (not Maria, who opened it).
    await vi.waitFor(() => expect(ballotPushes()).toHaveLength(2), {
      timeout: 10_000,
      interval: 100,
    });
    expect(
      ballotPushes()
        .map(([target]) => target.endpoint)
        .sort(),
    ).toEqual([joao.endpoint, leo.endpoint].sort());
    for (const [, payload] of ballotPushes()) {
      expect(JSON.parse(payload)).toMatchObject({
        title: "Maria propôs arquivar um lançamento.",
        url: `/votacoes/${opened.ballotId}`,
      });
    }

    // Fire reminder and close jobs early (simulating DB clock ahead of app).
    log.mockClear();
    await w.boss.send(queues.ballotReminder, { ballotId: opened.ballotId });
    await w.boss.send(queues.ballotClose, { ballotId: opened.ballotId });

    await vi.waitFor(
      () => {
        const lines = log.mock.calls.map(([line]) => line);
        expect(lines).toContainEqual(
          expect.stringMatching(
            new RegExp(`^${queues.ballotReminder} \\S+: rescheduled$`),
          ),
        );
        expect(lines).toContainEqual(
          expect.stringMatching(
            new RegExp(`^${queues.ballotClose} \\S+: rescheduled$`),
          ),
        );
      },
      { timeout: 10_000, interval: 100 },
    );

    // Logs must never leak names, reasons, amounts, or endpoints.
    for (const [line] of log.mock.calls) {
      expect(line).not.toContain("Maria");
      expect(line).not.toContain("Motivo secreto 987");
      expect(line).not.toContain(maria.endpoint);
    }

    // Maria votes yes, João votes yes -> unanimous approval closes ballot and
    // pushes the outcome to all three phones.
    send.mockClear();
    await castVote(
      w.app.db,
      w.boss,
      { memberId: s.maria, partnershipId: s.partnershipId },
      { ballotId: opened.ballotId, vote: "yes" },
    );
    await castVote(
      w.app.db,
      w.boss,
      { memberId: s.joao, partnershipId: s.partnershipId },
      { ballotId: opened.ballotId, vote: "yes" },
    );

    await vi.waitFor(() => expect(ballotPushes()).toHaveLength(3), {
      timeout: 10_000,
      interval: 100,
    });
    expect(
      ballotPushes()
        .map(([target]) => target.endpoint)
        .sort(),
    ).toEqual([joao.endpoint, maria.endpoint, leo.endpoint].sort());
    for (const [, payload] of ballotPushes()) {
      expect(JSON.parse(payload)).toMatchObject({
        title: "Votação aprovada.",
        url: `/votacoes/${opened.ballotId}`,
      });
    }
  }, 20_000);

  it.each(["entry", "member"] as const)(
    "closes overdue %s ballots on startup before consuming late reminders",
    async (kind) => {
      // Stop the shared worker, insert an overdue ballot + a queued reminder,
      // then start a fresh worker and verify it closes the ballot and sends ONLY
      // the outcome push (no late reminder).
      send.mockClear();
      log.mockClear();
      const s = await seed(w);
      const joao = await subscribedPhone(w, s.joao);
      const maria = await subscribedPhone(w, s.maria);
      const leo = await subscribedPhone(w, s.leo);
      const entry = await spend(w, s);
      await vi.waitFor(
        () =>
          expect(
            send.mock.calls.filter(
              ([, payload]) =>
                (JSON.parse(payload) as { tag?: string }).tag === entry.id,
            ),
          ).toHaveLength(2),
        { timeout: 10_000, interval: 100 },
      );

      await worker.stop({ graceful: false });
      send.mockClear();
      log.mockClear();

      const now = new Date();
      const past = new Date(now.getTime() - 60_000);
      const [overdue] = await w.t.db
        .insert(ballots)
        .values({
          partnershipId: s.partnershipId,
          kind,
          ...(kind === "entry"
            ? { entryId: entry.id, proposal: "archive" as const }
            : { targetMemberId: s.leo }),
          rule: "majority",
          openedBy: s.maria,
          reason: "Vencida com worker parado",
          openedAt: new Date(past.getTime() - 7 * 86_400_000),
          closesAt: past,
        })
        .returning({ id: ballots.id });
      await w.t.db.insert(ballotVoters).values([
        { ballotId: overdue!.id, memberId: s.joao },
        { ballotId: overdue!.id, memberId: s.maria },
      ]);
      await w.boss.send(queues.ballotReminder, { ballotId: overdue!.id });

      worker = await startJobQueue(w.app.connectionString);
      await startWorker({ db: w.app.db, boss: worker, send, log });

      const [closedRow] = await w.app.db
        .select({ outcome: ballots.outcome })
        .from(ballots)
        .where(eq(ballots.id, overdue!.id));
      expect(closedRow!.outcome).toBe("rejected");

      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3), {
        timeout: 10_000,
        interval: 100,
      });
      expect(send.mock.calls.map(([target]) => target.endpoint).sort()).toEqual(
        [joao.endpoint, maria.endpoint, leo.endpoint].sort(),
      );
      for (const [, payload] of send.mock.calls) {
        expect(JSON.parse(payload)).toMatchObject({
          title: "Votação rejeitada.",
          tag: overdue!.id,
          body:
            kind === "member"
              ? "O papel do membro não mudou. Toque para ver o resultado."
              : "O lançamento continua como estava. Toque para ver o resultado.",
        });
      }
    },
    20_000,
  );
});
