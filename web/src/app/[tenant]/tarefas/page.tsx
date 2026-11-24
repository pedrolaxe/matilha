import { TasksView } from "./tasks-view";

// Renderiza só no cliente, depois do login (ver [tenant]/layout.tsx).
export const instant = false;

export default function TasksPage() {
  return <TasksView />;
}
