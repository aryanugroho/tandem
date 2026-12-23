export function QuotaBar({ used, warn }: { used: number; warn: boolean }) {
  return (
    <div className="h-[4px] overflow-hidden rounded-radius-full bg-line">
      <div className={`h-full ${warn ? "bg-warn" : "bg-primary"}`} style={{ width: `${Math.round(used * 100)}%` }} />
    </div>
  );
}
