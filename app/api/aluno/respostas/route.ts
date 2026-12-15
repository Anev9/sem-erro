import { NextRequest, NextResponse } from 'next/server'
import type { Database } from '@/lib/database.types'
import { createAdminClient } from '@/lib/supabase-admin'
import { getAlunoId } from '@/lib/auth'
import { diaBrasil } from '@/lib/periodo'

const db = createAdminClient

type Empresa = Pick<Database['public']['Tables']['empresas']['Row'], 'id' | 'nome_fantasia'>
type ChecklistFuturo = Pick<Database['public']['Tables']['checklists_futuros']['Row'], 'id' | 'titulo' | 'empresa_id' | 'colaborador_id' | 'created_at'>
type Resposta = Pick<Database['public']['Tables']['checklist_respostas']['Row'], 'id' | 'resposta' | 'observacao' | 'item_id' | 'checklist_futuro_id' | 'colaborador_id' | 'respondido_em' | 'data_resposta'>

// Dia (YYYY-MM-DD, fuso do Brasil) em que a resposta foi dada
function diaDaResposta(r: Resposta): string | null {
  return diaBrasil(r.respondido_em ?? r.data_resposta)
}
type Item = Pick<Database['public']['Tables']['checklist_futuro_itens']['Row'], 'id' | 'titulo'>
type Colaborador = Pick<Database['public']['Tables']['colaboradores']['Row'], 'id' | 'nome'>

// GET [&empresa_id=Y][&data_inicio=Z][&data_fim=W][&resultado=conforme|nao_conforme]
export async function GET(request: NextRequest) {
  try {
    const alunoId = getAlunoId(request)
    if (!alunoId) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

    const { searchParams } = new URL(request.url)

    // 1. Empresas do aluno autenticado
    const { data: empresas } = await db()
      .from('empresas')
      .select('id, nome_fantasia')
      .eq('aluno_id', Number(alunoId))

    const empresaIds = (empresas as Empresa[] || []).map((e) => e.id)
    if (empresaIds.length === 0) return NextResponse.json({ empresas: [], respostas: [] })

    // 2. Filtro opcional por empresa_id (deve pertencer ao aluno)
    const empresaIdFiltro = searchParams.get('empresa_id')
    const empresaIdsFiltrados = empresaIdFiltro
      ? empresaIds.filter((id) => id === empresaIdFiltro)
      : empresaIds

    if (empresaIdsFiltrados.length === 0) return NextResponse.json({ empresas: empresas || [], respostas: [] })

    // 3. Checklists dessas empresas. Sem filtro de data aqui: checklists recorrentes
    // são criados uma vez e respondidos todo dia, então o período filtra as respostas.
    const dataInicio = searchParams.get('data_inicio')
    const dataFim = searchParams.get('data_fim')

    const { data: checklists } = await db()
      .from('checklists_futuros')
      .select('id, titulo, empresa_id, colaborador_id, created_at')
      .in('empresa_id', empresaIdsFiltrados)

    const checklistIds = (checklists as ChecklistFuturo[] || []).map((c) => c.id)
    if (checklistIds.length === 0) return NextResponse.json({ empresas: empresas || [], respostas: [] })

    // 4. Respostas, filtradas pelo dia em que foram dadas
    const { data: respostasTodas, error } = await db()
      .from('checklist_respostas')
      .select('id, resposta, observacao, item_id, checklist_futuro_id, colaborador_id, respondido_em, data_resposta')
      .in('checklist_futuro_id', checklistIds)
      .order('respondido_em', { ascending: false, nullsFirst: false })

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })

    const respostasRaw = (respostasTodas as Resposta[] || []).filter((r) => {
      if (!dataInicio && !dataFim) return true
      const dia = diaDaResposta(r)
      if (!dia) return false
      if (dataInicio && dia < dataInicio) return false
      if (dataFim && dia > dataFim) return false
      return true
    })

    if (respostasRaw.length === 0) {
      return NextResponse.json({ empresas: empresas || [], respostas: [] })
    }

    // 5. Itens dos checklists
    const itemIds = [...new Set((respostasRaw as Resposta[]).map((r) => r.item_id).filter((id): id is string => id !== null))]
    const { data: itens } = await db()
      .from('checklist_futuro_itens')
      .select('id, titulo')
      .in('id', itemIds)

    // 6. Colaboradores: quem respondeu cada item (um checklist pode ter vários
    // responsáveis); o colaborador_id do checklist só guarda o primeiro deles
    const colaboradorIds = [...new Set([
      ...(respostasRaw as Resposta[]).map((r) => r.colaborador_id),
      ...(checklists as ChecklistFuturo[] || []).map((c) => c.colaborador_id),
    ].filter((id): id is string => !!id))]
    const { data: colaboradores } = colaboradorIds.length > 0
      ? await db().from('colaboradores').select('id, nome').in('id', colaboradorIds)
      : { data: [] }

    // 7. Montar mapas
    const itensMap = Object.fromEntries((itens as Item[] || []).map((i) => [i.id, i]))
    const checklistsMap = Object.fromEntries((checklists as ChecklistFuturo[] || []).map((c) => [c.id, c]))
    const empresasMap = Object.fromEntries((empresas as Empresa[] || []).map((e) => [e.id, e]))
    const colaboradoresMap = Object.fromEntries((colaboradores as Colaborador[] || []).map((c) => [c.id, c]))

    // 8. Mapear e filtrar resultado
    const resultado = searchParams.get('resultado')

    let respostasMapeadas = (respostasRaw as Resposta[]).map((r) => {
      const checklist = r.checklist_futuro_id ? checklistsMap[r.checklist_futuro_id] : null
      const item = r.item_id ? itensMap[r.item_id] : null
      const empresa = checklist?.empresa_id ? empresasMap[checklist.empresa_id] : null
      const colaboradorId = r.colaborador_id ?? checklist?.colaborador_id
      const colaborador = colaboradorId ? colaboradoresMap[colaboradorId] : null

      const resultadoMapeado: string =
        r.resposta === 'sim' ? 'conforme' :
        r.resposta === 'nao' ? 'nao_conforme' : 'na'

      const dia = diaDaResposta(r) ?? diaBrasil(checklist?.created_at)
      const dataFormatada = dia ? dia.split('-').reverse().join('/') : ''

      return {
        id: r.id,
        empresa: empresa?.nome_fantasia || 'Desconhecida',
        empresa_id: empresa?.id || null,
        checklist: checklist?.titulo || 'Desconhecido',
        pergunta: item?.titulo || 'Item desconhecido',
        resposta: r.resposta === 'sim' ? 'Sim' : r.resposta === 'nao' ? 'Não' : 'N/A',
        resultado: resultadoMapeado,
        responsavel: colaborador?.nome || '-',
        data: dataFormatada,
        observacao: r.observacao || ''
      }
    })

    if (resultado && resultado !== 'todos') {
      respostasMapeadas = respostasMapeadas.filter((r) => r.resultado === resultado)
    }

    return NextResponse.json({ empresas: empresas || [], respostas: respostasMapeadas })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro interno'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
