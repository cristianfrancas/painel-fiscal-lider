"use client";

import { useState } from "react";
import { brl, monthLabel } from "@/lib/dashboard";
import { fiscalAdjustmentParticipants, simulateFiscalAdjustments, type FiscalAdjustmentBranch } from "@/lib/fiscal-adjustments";

const money = (cents: number) => brl.format(cents / 100);

export function FiscalAdjustmentsPanel({ month, branches }: { month: string; branches: FiscalAdjustmentBranch[] }) {
  const [simulatedFor, setSimulatedFor] = useState<string | null>(null);
  const participants = fiscalAdjustmentParticipants(branches);
  const excluded = branches.filter((branch) => !participants.some((item) => item.code === branch.code));
  const fingerprint = JSON.stringify([month, participants.map((row) => [row.code, row.entradas, row.saidas, row.resultado])]);
  const simulation = simulatedFor === fingerprint ? simulateFiscalAdjustments(participants) : null;

  return <div className="space-y-5">
    <section className="surface-card">
      <div className="surface-heading"><div><p className="section-eyebrow">AJUSTES FISCAIS · {monthLabel(month).toUpperCase()}</p><h3>Simulação proporcional de ICMS</h3><p className="toolbox-muted mt-2">A origem é a filial com maior saldo credor. O resultado atual considera saldo anterior, ICMS das entradas e saídas e DIFAL; a meta de pagamento de cada filial é rateada pelo valor contábil das saídas (faturamento).</p></div></div>
      <p className="toolbox-muted mt-3">Este cenário é apenas gerencial: não modifica a Apuração, o SPED, os saldos, as guias ou a Agenda Fiscal. Os valores não confirmam a possibilidade legal de transferência, especialmente entre estados; valide o procedimento com o responsável tributário antes de qualquer lançamento.</p>
      {excluded.length > 0 && <p className="toolbox-muted mt-3 rounded-xl border border-amber-400/60 p-3">Fora desta simulação por enquanto: {excluded.map((row) => `${row.code} · ${row.name}`).join(", ")}. Essas filiais continuam na Apuração Fiscal original e não entram no total nem nos ajustes simulados.</p>}
      <button type="button" className="primary-button mt-4" onClick={() => setSimulatedFor(fingerprint)}>Simular ajustes fiscais</button>
    </section>
    {simulation?.status === "blocked" && <p className="storage-warning" role="status">{simulation.reason} Nenhum lançamento foi feito.</p>}
    {simulation?.status === "simulated" && <>
      <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">CENÁRIO SIMULADO · FILIAIS PARTICIPANTES</p><h3>ICMS a pagar proporcional ao faturamento</h3></div></div>
        <div className="mt-4 grid gap-3 md:grid-cols-3"><div className="rounded-xl border p-4"><small className="surface-note">Origem · maior crédito</small><strong className="mt-1 block">{simulation.source.code} · {simulation.source.name}</strong><span>{money(simulation.source.resultado)} a recuperar hoje</span></div><div className="rounded-xl border p-4"><small className="surface-note">Total consolidado a pagar</small><strong className="mt-1 block text-xl">{money(simulation.totalPayable)}</strong><span>Conservado na simulação</span></div><div className="rounded-xl border p-4"><small className="surface-note">Além do crédito disponível na origem</small><strong className="mt-1 block text-xl">{money(simulation.beyondAvailableCredit)}</strong><span>Necessário para que a origem também fique a pagar</span></div></div>
        <div className="admin-table-scroll mt-5"><table className="w-full min-w-[1050px] text-sm"><thead><tr className="border-b text-left"><th className="p-3">Filial</th><th className="p-3 text-right">Entradas</th><th className="p-3 text-right">Faturamento · saídas</th><th className="p-3 text-right">Participação</th><th className="p-3 text-right">Resultado atual</th><th className="p-3 text-right">A pagar simulado</th><th className="p-3 text-right">Ajuste líquido hipotético</th></tr></thead><tbody>{simulation.rows.map((row) => <tr key={row.code} className="border-b"><td className="p-3 font-semibold">{row.code} · {row.name}{row.code === simulation.source.code && <small className="block font-normal">Origem do crédito</small>}</td><td className="p-3 text-right tabular-nums">{money(row.entradas)}</td><td className="p-3 text-right tabular-nums">{money(row.saidas)}</td><td className="p-3 text-right tabular-nums">{row.weightPercent.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%</td><td className="p-3 text-right tabular-nums">{money(row.resultado)}</td><td className="p-3 text-right font-semibold tabular-nums">{money(row.payableShare)}</td><td className="p-3 text-right tabular-nums">{row.adjustment > 0 ? "+" : ""}{money(row.adjustment)}</td></tr>)}</tbody><tfoot><tr className="font-bold"><td className="p-3">Total</td><td colSpan={3}></td><td className="p-3 text-right">{money(simulation.consolidatedResult)}</td><td className="p-3 text-right">{money(simulation.totalPayable)}</td><td className="p-3 text-right">{money(0)}</td></tr></tfoot></table></div>
      </section>
      <section className="surface-card"><div className="surface-heading"><div><p className="section-eyebrow">MOVIMENTOS HIPOTÉTICOS</p><h3>Da origem para as demais filiais</h3><p className="surface-note mt-2">São diferenças matemáticas entre o resultado atual e a meta simulada, não instruções de escrituração.</p></div></div>
        <p className="storage-warning mt-4" role="status">Para a origem também ficar a pagar, o ajuste de saída seria {money(simulation.outgoingAdjustment)}, acima do crédito atual em {money(simulation.beyondAvailableCredit)}. Portanto, a meta não pode ser atingida apenas transferindo o saldo credor existente.{simulation.reverseAdjustments.length ? " Algumas filiais também exigiriam ajuste no sentido contrário; não há solução apenas com saídas da origem." : ""}</p>
        <div className="admin-table-scroll mt-4"><table className="w-full min-w-[700px] text-sm"><thead><tr className="border-b text-left"><th className="p-3">Origem</th><th className="p-3">Destino</th><th className="p-3 text-right">Ajuste hipotético para o destino</th><th className="p-3 text-right">ICMS a pagar após o ajuste</th></tr></thead><tbody>{simulation.transfers.map((row) => <tr key={row.code} className="border-b"><td className="p-3">{simulation.source.code} · {simulation.source.name}</td><td className="p-3 font-semibold">{row.code} · {row.name}</td><td className="p-3 text-right tabular-nums">{money(row.adjustment)}</td><td className="p-3 text-right tabular-nums">{money(row.payableShare)}</td></tr>)}</tbody></table></div>
        {!simulation.transfers.length && <p className="surface-note mt-3">Nenhuma filial receberia ajuste positivo da origem nesta meta.</p>}
        {simulation.reverseAdjustments.length > 0 && <div className="mt-4 rounded-xl border border-amber-400 bg-amber-100 p-4 text-amber-950 dark:bg-amber-900/40 dark:text-amber-100"><strong>Ajustes no sentido contrário também seriam necessários</strong><p className="mt-2">{simulation.reverseAdjustments.map((row) => `${row.name}: ${money(-row.adjustment)}`).join(" · ")}</p></div>}
      </section>
    </>}
  </div>;
}
