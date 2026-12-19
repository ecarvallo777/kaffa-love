import Link from "next/link";
import type { ReactNode } from "react";

/*
 * Markdown simple para las guías: ## y ### títulos, párrafos, listas ("-" o "1."),
 * citas (">"), **negrita**, *cursiva* y [enlaces](/ruta). Nunca inserta HTML:
 * todo pasa por React, así que un texto con etiquetas se muestra tal cual.
 * Con `compact` (respuestas del Asistente del admin): letra más chica y tablas (| a | b |).
 */

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|\*(.+?)\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[1] !== undefined) out.push(<strong key={k} className="font-medium text-ink">{inline(m[1], k)}</strong>);
    else if (m[2] !== undefined) out.push(<em key={k}>{inline(m[2], k)}</em>);
    else {
      const href = m[4];
      const cls = "text-accent underline underline-offset-4 hover:text-accent-deep";
      if (href.startsWith("/")) out.push(<Link key={k} href={href} className={cls}>{m[3]}</Link>);
      else if (/^https:\/\//.test(href)) out.push(<a key={k} href={href} className={cls} rel="noopener noreferrer" target="_blank">{m[3]}</a>);
      else out.push(m[3]);
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const STYLES = {
  normal: {
    root: "text-lg leading-relaxed text-ink-soft",
    h3: "mt-8 font-display text-2xl font-light text-ink",
    h2: "mt-12 font-display text-3xl font-light tracking-tight text-ink",
    list: "mt-4 space-y-2 pl-6",
    p: "mt-4",
  },
  compact: {
    root: "text-[15px] leading-relaxed text-ink-soft [&>*:first-child]:mt-0",
    h3: "mt-4 font-medium text-ink",
    h2: "mt-5 font-display text-xl text-ink",
    list: "mt-2 space-y-1 pl-5",
    p: "mt-2",
  },
};

const isTableRow = (l: string) => /^\|.*\|$/.test(l.trim());
const isTableRule = (l: string) => /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(l.trim());
const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
/** Montos, cantidades y porcentajes se alinean a la derecha */
const numeric = (c: string) => /^[-−+]?\$?\s?[\d.,]+\s?%?$/.test(c.replace(/\*\*/g, ""));

export function Markdown({ text, compact = false }: { text: string; compact?: boolean }) {
  const st = STYLES[compact ? "compact" : "normal"];
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    const key = `b${i}`;
    if (!line) { i++; continue; }
    if (compact && isTableRow(line) && i + 1 < lines.length && isTableRule(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const body: string[][] = [];
      while (i < lines.length && isTableRow(lines[i])) body.push(cells(lines[i++]));
      blocks.push(
        <div key={key} className="mt-3 overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-sm">
            <thead className="bg-paper-2 text-left text-ink">
              <tr>{head.map((h, j) => <th key={j} className="px-3 py-2 font-medium whitespace-nowrap">{inline(h, `${key}-h${j}`)}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line bg-white">
              {body.map((r, ri) => (
                <tr key={ri}>{r.map((c, j) => <td key={j} className={`px-3 py-1.5 ${numeric(c) ? "text-right tabular-nums whitespace-nowrap" : ""}`}>{inline(c, `${key}-${ri}-${j}`)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (line.startsWith("### ")) {
      blocks.push(<h3 key={key} className={st.h3}>{inline(line.slice(4), key)}</h3>);
      i++;
    } else if (line.startsWith("## ") || (compact && line.startsWith("# "))) {
      blocks.push(<h2 key={key} className={st.h2}>{inline(line.replace(/^#{1,2} /, ""), key)}</h2>);
      i++;
    } else if (/^[-*] /.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*] /.test(lines[i].trim())) items.push(lines[i++].trim().slice(2));
      blocks.push(<ul key={key} className={`list-disc ${st.list}`}>{items.map((t, j) => <li key={j}>{inline(t, `${key}-${j}`)}</li>)}</ul>);
    } else if (/^\d+[.)] /.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)] /.test(lines[i].trim())) items.push(lines[i++].trim().replace(/^\d+[.)] /, ""));
      blocks.push(<ol key={key} className={`list-decimal ${st.list}`}>{items.map((t, j) => <li key={j}>{inline(t, `${key}-${j}`)}</li>)}</ol>);
    } else if (line.startsWith("> ")) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("> ")) quote.push(lines[i++].trim().slice(2));
      blocks.push(<blockquote key={key} className="mt-6 border-l-2 border-accent py-1 pl-6 font-display text-xl font-light text-ink italic">{inline(quote.join(" "), key)}</blockquote>);
    } else {
      const para: string[] = [];
      while (i < lines.length && lines[i].trim() && !/^(#{2,3} |[-*] |\d+[.)] |> )/.test(lines[i].trim()) && !(compact && isTableRow(lines[i]))) para.push(lines[i++].trim());
      blocks.push(<p key={key} className={st.p}>{inline(para.join(" "), key)}</p>);
    }
  }
  return <div className={st.root}>{blocks}</div>;
}
