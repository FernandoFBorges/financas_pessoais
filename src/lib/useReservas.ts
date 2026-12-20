import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { Reserva } from './types'

export const NOME_RESERVA_PADRAO = 'Reserva Geral'

export function useReservas() {
  const [reservas, setReservas] = useState<Reserva[]>([])
  const [loading, setLoading] = useState(true)

  const reload = useCallback(async () => {
    setLoading(true)
    let { data } = await supabase.from('reservas').select('*').order('created_at')
    if (!data || data.length === 0) {
      // Primeiro acesso (ou nenhuma reserva): cria a padrão. Se duas telas tentarem
      // ao mesmo tempo, a regra de nome único no banco barra a segunda — sem problema.
      await supabase.from('reservas').insert({ nome: NOME_RESERVA_PADRAO })
      data = (await supabase.from('reservas').select('*').order('created_at')).data
    }
    setReservas((data as Reserva[]) ?? [])
    setLoading(false)
  }, [])

  useEffect(() => {
    // Busca ao montar — sincronização com o Supabase (sistema externo).
    // oxlint-disable-next-line react/set-state-in-effect
    reload()
  }, [reload])

  return { reservas, loading, reload }
}
