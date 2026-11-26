import { Outlet } from "react-router";

// Layout for the MRP trace pages: the list lives in `mrp-trace._index.tsx`, the
// detail in `mrp-trace.$runId.tsx`.
export default function MrpTraceLayout() {
  return <Outlet />;
}
