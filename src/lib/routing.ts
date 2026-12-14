/** Image given to the PDP / Performance team for a routing: the approved version, else the latest. */
export const approvedKey = (r: any): string | undefined => {
  const vs = [...(r.shots?.shot_versions ?? [])].sort((a: any, b: any) => b.version_no - a.version_no);
  return (vs.find((v: any) => v.review_status === "approved") ?? vs[0])?.assets?.object_key;
};
export const who = (p: any): string => p?.full_name || p?.email || "someone";
export const shortDate = (t?: string | null): string =>
  t ? new Date(t).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
