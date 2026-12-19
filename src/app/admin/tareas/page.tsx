import { connection } from "next/server";
import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { fmtDateTime } from "@/lib/format";
import { fmtDue, getTasks, getTeam, todayChile, type Task } from "@/lib/tasks";
import { ActionForm } from "@/components/admin/action-form";
import { Card, Empty, Field, PageHeader, Pill, btn, field, textarea } from "@/components/admin/ui";
import { createTaskAction, deleteTaskAction, setTaskStatusAction, updateTaskAction } from "./actions";

export const metadata = { title: "Tareas" };

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ ver?: string }> }) {
  await connection();
  const staff = await requireStaff(["admin"], "/admin/tareas");
  const { ver } = await searchParams;
  const mine = ver === "mias";
  const [all, team] = await Promise.all([getTasks(), getTeam()]);
  const names = Object.fromEntries(team.map((t) => [t.id, t.name]));
  const today = todayChile();

  const visible = mine ? all.filter((t) => t.assignee === staff.userId) : all;
  const open = visible.filter((t) => t.status !== "lista");
  const groups = [
    { title: "Atrasadas", tone: "bad" as const, items: open.filter((t) => t.due && t.due < today) },
    { title: "Para hoy", tone: "wait" as const, items: open.filter((t) => t.due === today) },
    { title: "Próximas", tone: "info" as const, items: open.filter((t) => t.due && t.due > today) },
    { title: "Sin fecha", tone: "neutral" as const, items: open.filter((t) => !t.due) },
  ];
  const done = visible.filter((t) => t.status === "lista").slice(0, 20);

  return (
    <>
      <PageHeader title="Tareas" description="Lo que hay que hacer en la tienda, quién lo toma y para cuándo. Las atrasadas y las de hoy aparecen también en el Resumen." />

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start">
        <div className="space-y-8">
          <nav aria-label="Filtro" className="flex flex-wrap items-center gap-2">
            <Link href="/admin/tareas" className={`rounded-full px-4 py-1.5 text-sm ${!mine ? "bg-ink text-paper" : "border border-line hover:border-ink"}`}>
              Todas ({all.filter((t) => t.status !== "lista").length})
            </Link>
            <Link href="/admin/tareas?ver=mias" className={`rounded-full px-4 py-1.5 text-sm ${mine ? "bg-ink text-paper" : "border border-line hover:border-ink"}`}>
              Mías ({all.filter((t) => t.status !== "lista" && t.assignee === staff.userId).length})
            </Link>
            <a href="#nueva" className="ml-auto rounded-full bg-leaf px-4 py-1.5 text-sm text-paper lg:hidden">
              + Nueva tarea
            </a>
          </nav>

          {open.length === 0 && <Empty>{mine ? "No tienes tareas pendientes." : "No hay tareas pendientes. ¡Bien!"}</Empty>}

          {groups
            .filter((g) => g.items.length)
            .map((g) => (
              <section key={g.title}>
                <h2 className="mb-3 flex items-center gap-2 font-display text-2xl">
                  {g.title} <Pill tone={g.tone}>{g.items.length}</Pill>
                </h2>
                <ul className="space-y-3">
                  {g.items.map((t) => (
                    <TaskRow key={t.id} task={t} names={names} team={team} today={today} />
                  ))}
                </ul>
              </section>
            ))}

          {done.length > 0 && (
            <section>
              <h2 className="mb-3 font-display text-2xl">Listas</h2>
              <ul className="space-y-2">
                {done.map((t) => (
                  <TaskRow key={t.id} task={t} names={names} team={team} today={today} />
                ))}
              </ul>
            </section>
          )}
        </div>

        <div id="nueva" className="scroll-mt-6 lg:sticky lg:top-6">
          <Card title="Nueva tarea">
          <ActionForm action={createTaskAction} resetOnSuccess className="space-y-3">
            <TaskFields team={team} defaultAssignee={mine ? staff.userId : ""} />
            <button className={`${btn.primary} w-full`}>Agregar tarea</button>
          </ActionForm>
          </Card>
        </div>
      </div>
    </>
  );
}

function TaskFields({ team, task, defaultAssignee = "" }: { team: { id: string; name: string }[]; task?: Task; defaultAssignee?: string }) {
  return (
    <>
      <Field label="Qué hay que hacer">
        <input name="title" required maxLength={160} defaultValue={task?.title} className={field} placeholder="Ej.: pedir bolsas de 1 kg" />
      </Field>
      <Field label="Detalle (opcional)">
        <textarea name="notes" rows={2} maxLength={2000} defaultValue={task?.notes} className={textarea} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Responsable">
          <select name="assignee" defaultValue={task ? (task.assignee ?? "") : defaultAssignee} className={field}>
            <option value="">Sin asignar</option>
            {team.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Para cuándo">
          <input type="date" name="due" defaultValue={task?.due ?? ""} className={field} />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="priority" value="alta" defaultChecked={task?.priority === "alta"} className="size-4 accent-leaf" />
        Prioridad alta
      </label>
      <Field label="Enlace (opcional)" hint="Copia la dirección de un pedido, cliente o producto del admin.">
        <input name="link" defaultValue={task?.link ?? ""} className={field} placeholder="/admin/pedidos/…" />
      </Field>
    </>
  );
}

function TaskRow({ task: t, names, team, today }: { task: Task; names: Record<string, string>; team: { id: string; name: string }[]; today: string }) {
  const done = t.status === "lista";
  return (
    <li className={`rounded-2xl border bg-white p-4 ${t.priority === "alta" && !done ? "border-accent/50" : "border-line"} ${done ? "opacity-70" : ""}`}>
      <div className="flex items-start gap-3">
        <form action={setTaskStatusAction}>
          <input type="hidden" name="id" value={t.id} />
          <input type="hidden" name="status" value={done ? "pendiente" : "lista"} />
          <button
            aria-label={done ? `Volver a abrir: ${t.title}` : `Marcar lista: ${t.title}`}
            title={done ? "Volver a abrir" : "Marcar como lista"}
            className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-xs transition-colors ${done ? "border-leaf bg-leaf text-paper" : "border-ink-mute hover:border-leaf hover:bg-leaf/10"}`}
          >
            {done ? "✓" : ""}
          </button>
        </form>

        <div className="min-w-0 flex-1">
          <p className={`font-medium ${done ? "line-through" : ""}`}>{t.title}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
            {t.priority === "alta" && !done && <Pill tone="bad">Alta</Pill>}
            {t.status === "en_curso" && <Pill tone="info">En curso</Pill>}
            {t.due && !done && (
              <span className={t.due < today ? "font-medium text-danger-deep" : t.due === today ? "font-medium text-ink" : ""}>
                {t.due < today ? "Atrasada · " : t.due === today ? "Hoy · " : ""}
                {fmtDue(t.due)}
              </span>
            )}
            <span>{t.assignee ? (names[t.assignee] ?? "Ex miembro del equipo") : "Sin asignar"}</span>
            {t.link && (
              <Link href={t.link} className="underline underline-offset-2 hover:text-ink">
                Abrir →
              </Link>
            )}
            {done && t.doneAt && (
              <span className="text-ink-mute">
                Lista {fmtDateTime(t.doneAt)} · {t.doneBy}
              </span>
            )}
          </div>
          {t.notes && <p className="mt-2 text-sm whitespace-pre-line text-ink-soft">{t.notes}</p>}

        </div>

        {!done && (
          <form action={setTaskStatusAction} className="shrink-0">
            <input type="hidden" name="id" value={t.id} />
            <input type="hidden" name="status" value={t.status === "en_curso" ? "pendiente" : "en_curso"} />
            <button className="rounded-full border border-line px-3 py-1 text-xs hover:border-ink">{t.status === "en_curso" ? "Pausar" : "Empezar"}</button>
          </form>
        )}
      </div>
      {!done && (
        <details className="mt-2 pl-9 text-sm">
          <summary className="cursor-pointer text-ink-mute hover:text-ink">Editar</summary>
          <div className="mt-3 space-y-3">
            <ActionForm action={updateTaskAction} className="space-y-3">
              <input type="hidden" name="id" value={t.id} />
              <TaskFields team={team} task={t} />
              <button className={btn.primary}>Guardar cambios</button>
            </ActionForm>
            <ActionForm action={deleteTaskAction} confirm={`¿Eliminar «${t.title}»?`}>
              <input type="hidden" name="id" value={t.id} />
              <button className={btn.danger}>Eliminar tarea</button>
            </ActionForm>
          </div>
        </details>
      )}
    </li>
  );
}
