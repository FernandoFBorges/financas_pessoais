import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { fetchAllRows } from '../lib/fetchAllTransactions'
import { useCompetencia } from '../context/CompetenciaContext'
import { useReservas } from '../lib/useReservas'
import { MESES, formatBRL, type Reserva } from '../lib/types'

interface Movimento {
  reserva_id: string
  tipo: 'deposito' | 'resgate'
  valor: number
  competencia_mes: number
  competencia_ano: number
}

const seq = (ano: number, mes: number) => ano * 12 + mes

function numeroOuNull(texto: string): number | null {
  const t = texto.trim()
  if (t === '') return null
  const n = Number(t.replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

function paraCampo(n: number | null) {
  return n == null ? '' : String(n).replace('.', ',')
}

export default function Reservas() {
  const { mes, ano } = useCompetencia()
  const { reservas, loading: carregandoReservas, reload: recarregarReservas } = useReservas()

  const [movimentos, setMovimentos] = useState<Movimento[]>([])
  const [carregandoMov, setCarregandoMov] = useState(true)
  const [aviso, setAviso] = useState<string | null>(null)

  const [novoNome, setNovoNome] = useState('')
  const [novaMeta, setNovaMeta] = useState('')
  const [novoMensal, setNovoMensal] = useState('')

  const [editandoId, setEditandoId] = useState<string | null>(null)
  const [editNome, setEditNome] = useState('')
  const [editMeta, setEditMeta] = useState('')
  const [editMensal, setEditMensal] = useState('')

  const carregarMovimentos = useCallback(async () => {
    const dados = await fetchAllRows('reserva_movimentos', 'reserva_id, tipo, valor, competencia_mes, competencia_ano')
    setMovimentos(dados as unknown as Movimento[])
    setCarregandoMov(false)
  }, [])

  useEffect(() => {
    // Busca ao montar — sincronização com o Supabase (sistema externo).
    // oxlint-disable-next-line react/set-state-in-effect
    carregarMovimentos()
  }, [carregarMovimentos])

  const mesSeq = seq(ano, mes)

  function numeros(r: Reserva) {
    const da = movimentos.filter((m) => m.reserva_id === r.id)
    const saldo = da
      .filter((m) => seq(m.competencia_ano, m.competencia_mes) <= mesSeq)
      .reduce((s, m) => s + (m.tipo === 'deposito' ? Number(m.valor) : -Number(m.valor)), 0)
    const depositadoMes = da
      .filter((m) => m.tipo === 'deposito' && m.competencia_ano === ano && m.competencia_mes === mes)
      .reduce((s, m) => s + Number(m.valor), 0)
    const planejado = r.deposito_mensal != null ? Number(r.deposito_mensal) : 0
    const falta = Math.max(0, Math.round((planejado - depositadoMes) * 100) / 100)
    const meta = r.meta != null ? Number(r.meta) : null
    const pctMeta = meta && meta > 0 ? Math.max(0, Math.min(100, (saldo / meta) * 100)) : null
    return { saldo, depositadoMes, planejado, falta, meta, pctMeta }
  }

  const totalGeral = reservas.reduce((s, r) => s + numeros(r).saldo, 0)

  function traduzirErro(error: { code?: string; message: string }) {
    if (error.code === '23505') return 'Já existe uma reserva com esse nome.'
    if (error.code === '23503' || error.code === '23001') return 'Essa reserva já tem movimentos (depósitos ou resgates), então não dá para excluir.'
    return error.message
  }

  async function adicionar(e: FormEvent) {
    e.preventDefault()
    setAviso(null)
    if (!novoNome.trim()) return
    const { error } = await supabase.from('reservas').insert({
      nome: novoNome.trim(),
      meta: numeroOuNull(novaMeta),
      deposito_mensal: numeroOuNull(novoMensal),
    })
    if (error) {
      setAviso(traduzirErro(error))
      return
    }
    setNovoNome('')
    setNovaMeta('')
    setNovoMensal('')
    recarregarReservas()
  }

  function iniciarEdicao(r: Reserva) {
    setEditandoId(r.id)
    setEditNome(r.nome)
    setEditMeta(paraCampo(r.meta))
    setEditMensal(paraCampo(r.deposito_mensal))
  }

  async function salvarEdicao(id: string) {
    setAviso(null)
    if (!editNome.trim()) return
    const { error } = await supabase
      .from('reservas')
      .update({ nome: editNome.trim(), meta: numeroOuNull(editMeta), deposito_mensal: numeroOuNull(editMensal) })
      .eq('id', id)
    if (error) {
      setAviso(traduzirErro(error))
      return
    }
    setEditandoId(null)
    recarregarReservas()
  }

  async function excluir(r: Reserva) {
    setAviso(null)
    if (!confirm(`Excluir a reserva "${r.nome}"?`)) return
    const { error } = await supabase.from('reservas').delete().eq('id', r.id)
    if (error) {
      setAviso(traduzirErro(error))
      return
    }
    recarregarReservas()
  }

  async function depositarOQueFalta(r: Reserva, valor: number) {
    setAviso(null)
    const { error } = await supabase.from('reserva_movimentos').insert({
      reserva_id: r.id,
      tipo: 'deposito',
      valor,
      descricao: 'Depósito mensal',
      data_lancamento: new Date().toISOString().slice(0, 10),
      competencia_mes: mes,
      competencia_ano: ano,
    })
    if (error) {
      setAviso(error.message)
      return
    }
    carregarMovimentos()
  }

  const carregando = carregandoReservas || carregandoMov

  return (
    <div className="reservas-page">
      <div className="ledger-card">
        <h2 className="form-title">Reservas — {MESES[mes - 1]} / {ano}</h2>
        <p className="field-hint">
          Total guardado em todas as reservas até o fim deste mês: <strong className="mono">{formatBRL(totalGeral)}</strong>.
          Os números abaixo seguem a competência escolhida no topo.
        </p>

        <form className="inline-form" onSubmit={adicionar}>
          <input placeholder="Nome da reserva" value={novoNome} onChange={(e) => setNovoNome(e.target.value)} />
          <input inputMode="decimal" placeholder="Meta (R$)" value={novaMeta} onChange={(e) => setNovaMeta(e.target.value)} />
          <input inputMode="decimal" placeholder="Depósito mensal (R$)" value={novoMensal} onChange={(e) => setNovoMensal(e.target.value)} />
          <button className="btn btn-primary" type="submit">Adicionar</button>
        </form>

        {aviso && <p className="msg msg-erro">{aviso}</p>}
      </div>

      {carregando ? (
        <p className="empty-state">Carregando…</p>
      ) : (
        <div className="reservas-grid">
          {reservas.map((r) => {
            const n = numeros(r)
            const editando = editandoId === r.id
            return (
              <div className="ledger-card reserva-card" key={r.id}>
                {editando ? (
                  <div className="reserva-edit">
                    <label className="field"><span>Nome</span>
                      <input value={editNome} onChange={(e) => setEditNome(e.target.value)} autoFocus />
                    </label>
                    <label className="field"><span>Meta (R$) — deixe vazio se não tiver</span>
                      <input inputMode="decimal" value={editMeta} onChange={(e) => setEditMeta(e.target.value)} />
                    </label>
                    <label className="field"><span>Depósito mensal planejado (R$)</span>
                      <input inputMode="decimal" value={editMensal} onChange={(e) => setEditMensal(e.target.value)} />
                    </label>
                    <div className="form-actions">
                      <button className="btn btn-primary" onClick={() => salvarEdicao(r.id)}>Salvar</button>
                      <button className="btn btn-ghost" onClick={() => setEditandoId(null)}>Cancelar</button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="reserva-card-topo">
                      <h3 className="reserva-nome">{r.nome}</h3>
                      <span>
                        <button className="icon-btn" onClick={() => iniciarEdicao(r)} title="Editar">✎</button>
                        <button className="icon-btn icon-btn-danger" onClick={() => excluir(r)} title="Excluir">✕</button>
                      </span>
                    </div>

                    <div className="reserva-saldo mono">{formatBRL(n.saldo)}</div>

                    {n.meta != null && n.meta > 0 && (
                      <>
                        <div className="reserva-barra" role="progressbar" aria-valuenow={Math.round(n.pctMeta ?? 0)} aria-valuemin={0} aria-valuemax={100}>
                          <div className="reserva-barra-fill" style={{ width: `${n.pctMeta ?? 0}%` }} />
                        </div>
                        <p className="reserva-linha">
                          Meta {formatBRL(n.meta)} — {(n.pctMeta ?? 0).toFixed(0)}%
                          {n.saldo >= n.meta ? ' ✓ atingida' : ` · faltam ${formatBRL(n.meta - n.saldo)}`}
                        </p>
                      </>
                    )}

                    {n.planejado > 0 ? (
                      <>
                        <p className="reserva-linha">
                          Depósito do mês: planejado {formatBRL(n.planejado)} · depositado {formatBRL(n.depositadoMes)}
                          {n.falta > 0 ? ` · falta ${formatBRL(n.falta)}` : ' ✓ completo'}
                        </p>
                        {n.falta > 0 && (
                          <button className="btn btn-primary" onClick={() => depositarOQueFalta(r, n.falta)}>
                            Depositar {formatBRL(n.falta)}
                          </button>
                        )}
                      </>
                    ) : (
                      <p className="reserva-linha">Sem depósito mensal planejado.</p>
                    )}
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
