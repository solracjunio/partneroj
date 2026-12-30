import { type MouseEvent, type ReactNode, useId } from "react";

import type { Me } from "./api";
import { feedButtonLabel } from "./feed";
import { navigate } from "./routes";

/** The home screen's ways in, in two groups, each row with its icon. */
export function HomeLinks({
  role,
  unread,
  hasSettlement,
}: {
  role: Me["role"];
  unread: number;
  hasSettlement: boolean;
}) {
  return (
    <>
      <Group title="Acompanhar">
        <Row
          href="/atividades"
          icon="feed"
          title="Atividades"
          label={feedButtonLabel(unread)}
          badge={
            unread > 0
              ? `${unread} ${unread === 1 ? "nova" : "novas"}`
              : undefined
          }
          description="O que os sócios fizeram"
        />
        <Row
          href="/votacoes"
          icon="ballot"
          title="Votações"
          description="Aprovar ou contestar"
        />
        <Row
          href="/relatorios"
          icon="report"
          title="Relatórios"
          description="Para onde foi o dinheiro"
        />
        {hasSettlement && (
          <Row
            href="/acerto"
            icon="settlement"
            title="Acerto"
            description="Quem paga quem no fim"
          />
        )}
      </Group>
      <Group title="Sociedade">
        {/* Plan section 5, "Administração": only admins manage
            access, accounts and categories. */}
        {role === "admin" && (
          <>
            <Row
              href="/membros"
              icon="members"
              title="Membros e convites"
              description="Quem tem acesso"
            />
            <Row
              href="/contas-e-categorias"
              icon="choices"
              title="Contas e categorias"
              description="Cadastros do projeto"
            />
          </>
        )}
        <Row
          href="/auditoria"
          icon="audit"
          title="Auditoria"
          description="Histórico de tudo"
        />
      </Group>
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="group" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <div className="rows">{children}</div>
    </section>
  );
}

/* Line drawings of our own; the colour of each tile is in styles.css. */
const icons = {
  feed: (
    <>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" />
      <path d="M10 20a2 2 0 0 0 4 0" />
    </>
  ),
  ballot: (
    <>
      <path d="M9 12l2 2 4-4" />
      <rect x="4" y="4" width="16" height="16" rx="3" />
    </>
  ),
  report: <path d="M4 20h16M7 16v-5M12 16V5M17 16v-8" />,
  settlement: <path d="M7 8h13l-3-3M17 16H4l3 3" />,
  members: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20c0-3 3-5 6-5s6 2 6 5M16 5a3 3 0 0 1 0 6M18 15c2 .6 3 2.4 3 5" />
    </>
  ),
  choices: (
    <>
      <rect x="3" y="6" width="18" height="13" rx="3" />
      <path d="M3 10h18" />
    </>
  ),
  audit: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7v5l3 2" />
    </>
  ),
};

/** Without a reload; a click that asks for a new tab stays the browser's. */
function follow(event: MouseEvent, href: string): void {
  if (event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  navigate(href);
}

function Row({
  href,
  icon,
  title,
  label = title,
  badge,
  description,
}: {
  href: string;
  icon: keyof typeof icons;
  title: string;
  label?: string;
  badge?: string | undefined;
  description: string;
}) {
  const id = useId();
  return (
    <a
      className="row"
      href={href}
      aria-label={label}
      aria-describedby={id}
      onClick={(event) => follow(event, href)}
    >
      <span className={`tile tile-${icon}`}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {icons[icon]}
        </svg>
      </span>
      <span className="row-text">
        <span className="row-title">{title}</span>
        <span className="row-description" id={id}>
          {description}
        </span>
      </span>
      {badge && <span className="badge badge-Novo">{badge}</span>}
      <span className="go" aria-hidden="true">
        ›
      </span>
    </a>
  );
}
