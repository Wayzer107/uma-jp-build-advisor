import type { ReactNode } from "react";

const paths = {
  download: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  copy: "M9 9h11v12H9zM15 5V3H4v12h1",
  down: "m5 9 7 7 7-7",
  double: "m5 5 7 6 7-6M5 13l7 6 7-6",
  list: "M4 5h.01M4 12h.01M4 19h.01M9 5h11M9 12h11M9 19h11",
  bookmark: "M5 3.5h14V21l-7-4.5L5 21Z",
  external: "M14 4h6v6m0-6-9 9m-2-8H4v15h15v-5",
  close: "M6 6l12 12M6 18 18 6",
  sliders: "M2 7h10m6 0h4M2 17h4m6 0h10M18 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM12 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function shortName(name: string) {
  return name.replace(/^\[[^\]]+\]\s*/u, "").trim() || name;
}

export function Link({ href, children }: { href?: string | null; children: ReactNode }) {
  return href && /^https?:\/\//i.test(href) ? (
    <a href={href} target="_blank" rel="noreferrer">
      {children} <Icon name="external" />
    </a>
  ) : (
    <>{children}</>
  );
}

export function Disclosure({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <details className={className}>
      <summary>
        <Icon name="down" />
        {label}
      </summary>
      {children}
    </details>
  );
}
