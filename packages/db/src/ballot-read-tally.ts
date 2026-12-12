interface VoteRow {
  ballotId: string;
  memberId: string;
  approve: boolean;
}

export function countVotesByBallot(
  voteRows: readonly VoteRow[],
  viewerId: string,
) {
  const counts = new Map<
    string,
    { yes: number; no: number; myVote: "yes" | "no" | null }
  >();
  for (const vote of voteRows) {
    const count = counts.get(vote.ballotId) ?? { yes: 0, no: 0, myVote: null };
    if (vote.approve) count.yes += 1;
    else count.no += 1;
    if (vote.memberId === viewerId) count.myVote = vote.approve ? "yes" : "no";
    counts.set(vote.ballotId, count);
  }
  return counts;
}
