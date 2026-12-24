import { PROGRAMS } from "@/lib/connectors/registry";
import type { Dict } from "@/lib/i18n/dictionaries";
import { Card, Table, Td } from "./ui";

export function Connections({ t }: { t: Dict }) {
  const l = t.ready.conn;
  return (
    <Card title={l.title} className="mt-6">
      <p className="mb-3 text-sm text-muted">{l.intro}</p>
      <Table head={[l.program, l.now, l.live]}>
        {PROGRAMS.map((p) => <tr key={p.key}><Td className="whitespace-normal font-medium">{p.name ?? l.names[p.key]}</Td><Td className="whitespace-normal">{l.how[p.now]}</Td><Td className="whitespace-normal text-muted">{l.state[p.live]}</Td></tr>)}
      </Table>
      <p className="mt-3 text-sm">{l.never}</p>
    </Card>
  );
}
