/** `archived` areas are offered only when they are the current value, so new work never lands in them. */
export function TicketAreaField({ id, label, areas, value, disabled, onChange }: {
  id: string; label: string; areas: { id: string; label: string; archived?: boolean }[];
  value: string | undefined; disabled?: boolean; onChange: (area: string) => void;
}) {
  return <div>
    <label htmlFor={id}>{label}</label>
    <select id={id} value={value ?? ""} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
      {value && !areas.some((area) => area.id === value) && <option value={value}>{value}</option>}
      {areas.filter((area) => !area.archived || area.id === value).map((area) =>
        <option key={area.id} value={area.id}>{area.archived ? `${area.label} (archivado)` : area.label}</option>)}
    </select>
  </div>;
}
