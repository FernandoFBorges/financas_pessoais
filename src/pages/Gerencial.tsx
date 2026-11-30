import { useEffect, useMemo, useState } from 'react'
import {
  ResponsiveContainer, BarChart, Bar, LineChart, Line, Cell, ReferenceLine,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from 'recharts'
import { supabase } from '../lib/supabase'
import { fetchAllRows } from '../lib/fetchAllTransactions'
import { useLookups } from '../lib/useLookups'
import { useCompetencia } from '../context/CompetenciaContext'
import { valorEfetivoRealizado, formatBRL, MESES } from '../lib/types'

interface LinhaTransacao {
  tipo: 'despesa' | 'receita'
  valor: number
  valor_efetivo: number | null
  competencia_mes: number
  competencia_ano: number
  categoria_id: string | null
  recorrente: boolean
  grupo_parcelamento_id: string | null
}

interface LinhaReserva {
  tipo: 'deposito' | 'resgate'
  valor: number
  competencia_mes: number
  competencia_ano: number
}

function seq(ano: number, mes: number) {
  return ano * 12 + mes
}

function competenciaLabel(mes: number, ano: number) {
  return `${MESES[mes - 1].slice(0, 3)}/${String(ano).slice(2)}`
}

export default function Gerencial() {
  const { mes: mesAtual, ano: anoAtual } = useCompetencia()
  const { categories } = useLookups()

  const [mesInicio, setMesInicio] = useState(1)
  const [anoInicio, setAnoInicio] = useState(anoAtual)
  const [mesFim, setMesFim] = useState(mesAtual)
  const [anoFim, setAnoFim] = useState(anoAtual)

  const [transacoes, setTransacoes] = useState<LinhaTransacao[]>([])
  const [reserva, setReserva] = useState<LinhaReserva[]>([])
  const [saldoInicialGeral, setSaldoInicialGeral] = useState(0)
  const [carregando, setCarregando] = useState(true)

  useEffect(() => {
    async function carregar() {
      setCarregando(true)
      const [dadosTransacoes, dadosReserva, dadosSettings] = await Promise.all([
        fetchAllRows(
          'transactions',
          'tipo, valor, valor_efetivo, competencia_mes, competencia_ano, categoria_id, recorrente, grupo_parcelamento_id'
        ),
        fetchAllRows('reserva_movimentos', 'tipo, valor, competencia_mes, competencia_ano'),
        supabase.from('user_settings').select('saldo_inicial').maybeSingle(),
      ])
      setTransacoes(dadosTransacoes as unknown as LinhaTransacao[])
      setReserva(dadosReserva as unknown as LinhaReserva[])
      setSaldoInicialGeral(
        dadosSettings.data?.saldo_inicial != null ? Number(dadosSettings.data.saldo_inicial) : 0
      )
      setCarregando(false)
    }
    carregar()
  }, [])

  const nomeCategoria = (id: string | null) => categories.find((c) => c.id === id)?.nome ?? 'Sem categoria'

  const inicioSeq = seq(anoInicio, mesInicio)
  const fimSeq = seq(anoFim, mesFim)
  const intervaloValido = inicioSeq <= fimSeq

  const meses = useMemo(() => {
    if (!intervaloValido) return []
    const lista: { mes: number; ano: number }[] = []
    let atual = { mes: mesInicio, ano: anoInicio }
    while (seq(atual.ano, atual.mes) <= fimSeq) {
      lista.push(atual)
      atual = atual.mes === 12 ? { mes: 1, ano: atual.ano + 1 } : { mes: atual.mes + 1, ano: atual.ano }
    }
    return lista
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mesInicio, anoInicio, mesFim, anoFim, intervaloValido])

  // ---------- Gráfico 1: Receita x Despesa (efetivo) por competência ----------
  // ---------- Gráfico 3: Fixas x Variáveis ----------
  // ---------- Resultado do mês (sobra ou falta, em R$ e em %) ----------
  const dadosMensais = useMemo(() => {
    return meses.map(({ mes, ano }) => {
      const doMes = transacoes.filter((t) => t.competencia_mes === mes && t.competencia_ano === ano)
      const receitas = doMes.filter((t) => t.tipo === 'receita')
      const despesas = doMes.filter((t) => t.tipo === 'despesa')

      const receitaEfetivo = receitas.reduce((s, t) => s + valorEfetivoRealizado(t), 0)
      const despesaEfetivo = despesas.reduce((s, t) => s + valorEfetivoRealizado(t), 0)

      const fixas = despesas.filter((t) => t.recorrente || t.grupo_parcelamento_id != null)
      const variaveis = despesas.filter((t) => !t.recorrente && !t.grupo_parcelamento_id)
      const despesaFixaEfetivo = fixas.reduce((s, t) => s + valorEfetivoRealizado(t), 0)
      const despesaVariavelEfetivo = variaveis.reduce((s, t) => s + valorEfetivoRealizado(t), 0)

      // Empréstimo não é renda de verdade — fica de fora do % comprometida e do
      // Salário x PJ, senão infla artificialmente a saúde financeira do mês.
      const receitasEmprestimo = receitas.filter((t) => nomeCategoria(t.categoria_id) === 'Empréstimo')
      const teveEmprestimo = receitasEmprestimo.some((t) => valorEfetivoRealizado(t) > 0)
      const receitaSemEmprestimo = receitaEfetivo - receitasEmprestimo.reduce((s, t) => s + valorEfetivoRealizado(t), 0)

      // Resultado do mês = o que sobrou (ou faltou): receita real (sem empréstimo) menos despesa real.
      const resultado = receitaSemEmprestimo - despesaEfetivo
      const resultadoPct = receitaSemEmprestimo > 0 ? (resultado / receitaSemEmprestimo) * 100 : null

      // Salário (receita fixa) do mês
      const salarioEfetivo = receitas
        .filter((t) => nomeCategoria(t.categoria_id) === 'Salário')
        .reduce((s, t) => s + valorEfetivoRealizado(t), 0)

      // Reserva do mês: depósito sai do saldo (empilha na coluna de despesa) e
      // resgate volta pro saldo (empilha na coluna de receita).
      const reservaDoMes = reserva.filter((r) => r.competencia_mes === mes && r.competencia_ano === ano)
      const depositoReserva = reservaDoMes
        .filter((r) => r.tipo === 'deposito')
        .reduce((s, r) => s + Number(r.valor), 0)
      const resgateReserva = reservaDoMes
        .filter((r) => r.tipo === 'resgate')
        .reduce((s, r) => s + Number(r.valor), 0)

      return {
        competencia: competenciaLabel(mes, ano) + (teveEmprestimo ? ' 💰' : ''),
        receita: receitaEfetivo,
        receitaSemEmprestimo,
        receitaEmprestimo: receitaEfetivo - receitaSemEmprestimo,
        resgateReserva,
        depositoReserva,
        despesa: despesaEfetivo,
        receitaFixa: salarioEfetivo,
        receitaVariavel: receitaSemEmprestimo - salarioEfetivo,
        fixas: despesaFixaEfetivo,
        variaveis: despesaVariavelEfetivo,
        resultado,
        resultadoPct,
        // limitado a ±200% só pro desenho (mês com receita quase zero estouraria a escala)
        resultadoPctGrafico: resultadoPct == null ? null : Math.max(-200, Math.min(200, resultadoPct)),
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meses, transacoes, reserva, categories])

  // Duas escalas (R$ e %) com o zero no mesmo ponto: domínio simétrico em volta do zero.
  const escalaResultado = useMemo(() => {
    const bonito = (x: number) => {
      if (x <= 0) return 1
      const passo = Math.pow(10, Math.floor(Math.log10(x))) / 2
      return Math.ceil(x / passo) * passo
    }
    const maxR = Math.max(0, ...dadosMensais.map((d) => Math.abs(d.resultado)))
    const maxP = Math.max(0, ...dadosMensais.map((d) => Math.abs(d.resultadoPctGrafico ?? 0)))
    return { valor: bonito(maxR), pct: bonito(maxP) }
  }, [dadosMensais])

  // ---------- Gráfico 2: Saldo acumulado — Geral e Reserva juntos ----------
  const dadosSaldo = useMemo(() => {
    if (meses.length === 0) return []

    const netAntes = transacoes
      .filter((t) => seq(t.competencia_ano, t.competencia_mes) < inicioSeq)
      .reduce((acc, t) => {
        const ef = valorEfetivoRealizado(t)
        return acc + (t.tipo === 'receita' ? ef : -ef)
      }, 0)

    const netReservaAntes = reserva
      .filter((r) => seq(r.competencia_ano, r.competencia_mes) < inicioSeq)
      .reduce((acc, r) => acc + (r.tipo === 'deposito' ? Number(r.valor) : -Number(r.valor)), 0)

    let saldoCorrente = saldoInicialGeral + netAntes - netReservaAntes
    let saldoReservaCorrente = netReservaAntes

    return meses.map(({ mes, ano }) => {
      const doMes = transacoes.filter((t) => t.competencia_mes === mes && t.competencia_ano === ano)
      const receitaEfetivo = doMes.filter((t) => t.tipo === 'receita').reduce((s, t) => s + valorEfetivoRealizado(t), 0)
      const despesaEfetivo = doMes.filter((t) => t.tipo === 'despesa').reduce((s, t) => s + valorEfetivoRealizado(t), 0)
      const reservaDoMes = reserva.filter((r) => r.competencia_mes === mes && r.competencia_ano === ano)
      const netReservaMes = reservaDoMes.reduce(
        (acc, r) => acc + (r.tipo === 'deposito' ? Number(r.valor) : -Number(r.valor)),
        0
      )
      saldoCorrente = saldoCorrente + receitaEfetivo - despesaEfetivo - netReservaMes
      saldoReservaCorrente += netReservaMes
      return {
        competencia: competenciaLabel(mes, ano),
        saldoGeral: saldoCorrente,
        saldoReserva: saldoReservaCorrente,
      }
    })
  }, [meses, transacoes, reserva, saldoInicialGeral, inicioSeq])

  return (
    <div>
      <div className="ledger-card periodo-card">
        <h2 className="form-title">Período</h2>
        <div className="periodo-selects">
          <label className="field">
            <span>De</span>
            <span className="competencia-inline">
              <select value={mesInicio} onChange={(e) => setMesInicio(Number(e.target.value))}>
                {MESES.map((m, i) => (
                  <option key={m} value={i + 1}>{m}</option>
                ))}
              </select>
              <input type="number" value={anoInicio} onChange={(e) => setAnoInicio(Number(e.target.value))} />
            </span>
          </label>
          <label className="field">
            <span>Até</span>
            <span className="competencia-inline">
              <select value={mesFim} onChange={(e) => setMesFim(Number(e.target.value))}>
                {MESES.map((m, i) => (
                  <option key={m} value={i + 1}>{m}</option>
                ))}
              </select>
              <input type="number" value={anoFim} onChange={(e) => setAnoFim(Number(e.target.value))} />
            </span>
          </label>
        </div>
        {!intervaloValido && <p className="msg msg-erro">A competência "De" precisa ser antes ou igual a "Até".</p>}
      </div>

      {carregando ? (
        <p className="empty-state">Carregando…</p>
      ) : !intervaloValido ? null : (
        <div className="gerencial-grid">
          <div className="ledger-card chart-card">
            <h3 className="chart-title">Receita x Despesa por competência</h3>
            <p className="chart-caption">
              Na coluna de receita, a parte amarela é "Empréstimo" e a parte azul-turquesa é resgate da reserva; o resto é
              receita de verdade. Na coluna de despesa, a parte azul é o que foi depositado na reserva no mês.
            </p>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={dadosMensais}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                <XAxis dataKey="competencia" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => formatBRL(v)} width={80} />
                <Tooltip formatter={(v) => formatBRL(Number(v))} />
                <Legend />
                <Bar dataKey="receitaSemEmprestimo" name="Receita" stackId="receita" fill="var(--color-receita)" />
                <Bar dataKey="receitaEmprestimo" name="Empréstimo" stackId="receita" fill="var(--color-gold)" />
                <Bar dataKey="resgateReserva" name="Resgate da reserva" stackId="receita" fill="#0891B2" radius={[4, 4, 0, 0]} />
                <Bar dataKey="despesa" name="Despesa" stackId="despesa" fill="var(--color-despesa)" />
                <Bar dataKey="depositoReserva" name="Depósito na reserva" stackId="despesa" fill="var(--color-primary)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="ledger-card chart-card">
            <h3 className="chart-title">Saldo acumulado — Geral x Reserva</h3>
            <ResponsiveContainer width="100%" height={280}>
              <LineChart data={dadosSaldo}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                <XAxis dataKey="competencia" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => formatBRL(v)} width={80} />
                <Tooltip formatter={(v) => formatBRL(Number(v))} />
                <Legend />
                <Line type="monotone" dataKey="saldoGeral" name="Saldo geral" stroke="var(--color-primary)" strokeWidth={2.5} dot={{ r: 3 }} />
                <Line type="monotone" dataKey="saldoReserva" name="Reserva" stroke="var(--color-gold)" strokeWidth={2.5} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="ledger-card chart-card">
            <h3 className="chart-title">Receitas e Despesas: Fixas x Variáveis</h3>
            <p className="chart-caption">
              Receita fixa = Salário; receita variável = as demais (sem "Empréstimo" nem resgate da reserva).
              Despesa fixa = recorrentes e parceladas; variável = o resto.
            </p>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={dadosMensais}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                <XAxis dataKey="competencia" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => formatBRL(v)} width={80} />
                <Tooltip formatter={(v) => formatBRL(Number(v))} />
                <Legend />
                <Bar dataKey="receitaFixa" name="Receita fixa (Salário)" stackId="r" fill="var(--color-receita)" />
                <Bar dataKey="receitaVariavel" name="Receita variável" stackId="r" fill="#86EFAC" radius={[4, 4, 0, 0]} />
                <Bar dataKey="fixas" name="Despesa fixa" stackId="d" fill="var(--color-primary)" />
                <Bar dataKey="variaveis" name="Despesa variável" stackId="d" fill="var(--color-gold)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="ledger-card chart-card">
            <h3 className="chart-title">Resultado do mês — sobra ou falta</h3>
            <p className="chart-caption">
              Receita real (sem "Empréstimo") menos despesa real. Barra forte = valor em R$ (eixo da esquerda); barra
              clara = % da receita do mês (eixo da direita). Verde = sobrou, vermelho = faltou. Meses com 💰 tiveram
              entrada de empréstimo.
            </p>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={dadosMensais}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                <XAxis dataKey="competencia" tick={{ fontSize: 11 }} />
                <YAxis
                  yAxisId="valor"
                  tick={{ fontSize: 11 }}
                  tickFormatter={(v) => formatBRL(v)}
                  width={80}
                  domain={[-escalaResultado.valor, escalaResultado.valor]}
                  tickCount={5}
                />
                <YAxis
                  yAxisId="pct"
                  orientation="right"
                  tick={{ fontSize: 11 }}
                  tickFormatter={(v) => `${v}%`}
                  width={50}
                  domain={[-escalaResultado.pct, escalaResultado.pct]}
                  tickCount={5}
                />
                <ReferenceLine yAxisId="valor" y={0} stroke="var(--color-ink-soft)" />
                <Tooltip
                  formatter={(v, nome, item) => {
                    const linha = item.payload as { resultadoPct: number | null }
                    return nome === 'Resultado (R$)'
                      ? formatBRL(Number(v))
                      : linha.resultadoPct == null
                        ? 'sem receita'
                        : `${linha.resultadoPct.toFixed(0)}%`
                  }}
                />
                <Bar yAxisId="valor" dataKey="resultado" name="Resultado (R$)">
                  {dadosMensais.map((d, i) => (
                    <Cell key={i} fill={d.resultado >= 0 ? 'var(--color-receita)' : 'var(--color-despesa)'} />
                  ))}
                </Bar>
                <Bar yAxisId="pct" dataKey="resultadoPctGrafico" name="% da receita">
                  {dadosMensais.map((d, i) => (
                    <Cell
                      key={i}
                      fill={d.resultado >= 0 ? 'var(--color-receita)' : 'var(--color-despesa)'}
                      fillOpacity={0.4}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
            <div className="chart-caption" style={{ display: 'flex', gap: 16, justifyContent: 'center', margin: '4px 0 0' }}>
              <span><span style={{ display: 'inline-block', width: 10, height: 10, background: 'var(--color-ink-soft)', marginRight: 6 }} />Resultado (R$)</span>
              <span><span style={{ display: 'inline-block', width: 10, height: 10, background: 'var(--color-ink-soft)', opacity: 0.4, marginRight: 6 }} />% da receita</span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
