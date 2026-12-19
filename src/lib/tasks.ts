import "server-only";
import { randomUUID } from "node:crypto";
import { readConfigJson, writeConfigJson } from "@/lib/config-store";
import { createAdminClient } from "@/lib/supabase/admin";
import { logEvent } from "@/lib/events";
import { isoToChileLocal } from "@/lib/format";

/*
 * Lista de tareas del equipo (Admin → Inicio → Tareas). Sin tablas nuevas: JSON privado en
 * Supabase Storage (config/tareas.json). Cada tarea puede tener responsable (persona del equipo),
 * fecha límite, prioridad y un enlace a algo del admin (un pedido, una cafetería, un producto).
 * Las que vencen hoy o están atrasadas se muestran en el Resumen.
 */

const FILE = "tareas.json";
const MAX_DONE = 200;

export type TaskStatus = "pendiente" | "en_curso" | "lista";
export type TaskPriority = "alta" | "normal";

export type Task = {
  id: string;
  title: string;
  notes: string;
  /** user_id de la persona del equipo, o null si nadie la tomó */
  assignee: string | null;
  /** Fecha límite YYYY-MM-DD (hora de Chile), o null */
  due: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  /** Ruta del admin relacionada, por ejemplo /admin/pedidos/… */
  link: string | null;
  createdAt: string;
  createdBy: string;
  doneAt?: string;
  doneBy?: string;
};

export type TaskInput = Pick<Task, "title" | "notes" | "assignee" | "due" | "priority" | "link">;

export const TASK_STATUS: Record<TaskStatus, string> = { pendiente: "Pendiente", en_curso: "En curso", lista: "Lista" };

/** Hoy en Chile, YYYY-MM-DD */
export const todayChile = () => isoToChileLocal(new Date()).slice(0, 10);

const dayFmt = new Intl.DateTimeFormat("es-CL", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
/** "vie, 19 dic" para una fecha YYYY-MM-DD */
export const fmtDue = (due: string) => dayFmt.format(new Date(`${due}T12:00:00Z`));

const read = () => readConfigJson<Task[]>(FILE, []);

/** Solo rutas internas del admin (evita enlaces a otros sitios) */
export function cleanLink(v: string | null | undefined) {
  let s = (v ?? "").trim();
  if (!s) return null;
  try {
    // Acepta también la dirección completa copiada del navegador
    if (/^https?:\/\//i.test(s)) {
      const u = new URL(s);
      s = u.pathname + u.search + u.hash;
    }
  } catch {
    return null;
  }
  return /^\/admin(\/|$|\?|#)/.test(s) ? s.slice(0, 300) : null;
}

export function cleanTaskInput(i: Partial<TaskInput>): TaskInput | { error: string } {
  const title = (i.title ?? "").trim().replace(/\s+/g, " ").slice(0, 160);
  if (!title) return { error: "Escribe qué hay que hacer." };
  const due = (i.due ?? "").trim();
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return { error: "La fecha no es válida." };
  const linkRaw = (i.link ?? "").trim();
  const link = cleanLink(linkRaw);
  if (linkRaw && !link) return { error: "El enlace debe ser una página del admin (empieza con /admin)." };
  return {
    title,
    notes: (i.notes ?? "").trim().slice(0, 2000),
    assignee: i.assignee?.trim() || null,
    due: due || null,
    priority: i.priority === "alta" ? "alta" : "normal",
    link,
  };
}

/** Pendientes primero (atrasadas y con fecha más cercana arriba, alta prioridad antes), luego las listas */
export function sortTasks(list: Task[]) {
  const key = (t: Task) => [t.status === "lista" ? 1 : 0, t.due ?? "9999-99-99", t.priority === "alta" ? 0 : 1, t.createdAt] as const;
  return [...list].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
    return 0;
  });
}

export async function getTasks() {
  return sortTasks(await read());
}

/** Personas del equipo que pueden tomar tareas */
export async function getTeam(): Promise<{ id: string; name: string }[]> {
  const { data } = await createAdminClient().from("staff").select("user_id, name").order("name");
  return (data ?? []).map((s) => ({ id: s.user_id, name: s.name }));
}

export async function addTask(input: TaskInput, by: string) {
  const list = await read();
  const t: Task = { id: randomUUID(), ...input, status: "pendiente", createdAt: new Date().toISOString(), createdBy: by };
  await writeConfigJson(FILE, trim([t, ...list]));
  await logEvent("tarea_creada", "task", t.id, { titulo: t.title, responsable: t.assignee, vence: t.due, por: by });
  return t;
}

export async function updateTask(id: string, input: TaskInput, by: string) {
  const list = await read();
  const t = list.find((x) => x.id === id);
  if (!t) throw new Error("No encontramos la tarea (quizás alguien la eliminó).");
  Object.assign(t, input);
  await writeConfigJson(FILE, list);
  await logEvent("tarea_editada", "task", id, { titulo: t.title, por: by });
}

export async function setTaskStatus(id: string, status: TaskStatus, by: string) {
  const list = await read();
  const t = list.find((x) => x.id === id);
  if (!t) throw new Error("No encontramos la tarea (quizás alguien la eliminó).");
  if (t.status === status) return;
  t.status = status;
  if (status === "lista") {
    t.doneAt = new Date().toISOString();
    t.doneBy = by;
  } else {
    delete t.doneAt;
    delete t.doneBy;
  }
  await writeConfigJson(FILE, trim(list));
  if (status === "lista") await logEvent("tarea_lista", "task", id, { titulo: t.title, por: by });
}

export async function deleteTask(id: string, by: string) {
  const list = await read();
  const t = list.find((x) => x.id === id);
  if (!t) return;
  await writeConfigJson(FILE, list.filter((x) => x.id !== id));
  await logEvent("tarea_eliminada", "task", id, { titulo: t.title, por: by });
}

/** Guarda todas las pendientes y solo las últimas listas */
function trim(list: Task[]) {
  const open = list.filter((t) => t.status !== "lista");
  const done = list
    .filter((t) => t.status === "lista")
    .sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""))
    .slice(0, MAX_DONE);
  return [...open, ...done];
}
