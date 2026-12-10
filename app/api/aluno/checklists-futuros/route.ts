import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-admin'
import { getAlunoId } from '@/lib/auth'
import { logger } from '@/lib/logger'

const db = createAdminClient

export async function GET(request: NextRequest) {
  const alunoId = getAlunoId(request)
  if (!alunoId) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  const { searchParams } = new URL(request.url)
  const empresaId = searchParams.get('empresa_id')
  const checklistId = searchParams.get('checklist_id')

  // Itens de um checklist específico — verificar ownership via empresa
  if (checklistId) {
    const { data: checklist } = await db()
      .from('checklists_futuros')
      .select('id, empresa_id')
      .eq('id', checklistId)
      .single()

    if (!checklist) return NextResponse.json({ error: 'Checklist não encontrado' }, { status: 404 })

    const { data: empresa } = await db()
      .from('empresas')
      .select('id')
      .eq('id', checklist.empresa_id)
      .eq('aluno_id', alunoId)
      .single()

    if (!empresa) return NextResponse.json({ error: 'Sem permissão' }, { status: 403 })

    const { data, error } = await db()
      .from('checklist_futuro_itens')
      .select('id, titulo, ordem')
      .eq('checklist_futuro_id', checklistId)
      .order('ordem')
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json(data || [])
  }

  // Checklists de uma empresa — verificar que empresa pertence ao aluno
  if (empresaId) {
    const { data: empresa } = await db()
      .from('empresas')
      .select('id')
      .eq('id', empresaId)
      .eq('aluno_id', alunoId)
      .single()

    if (!empresa) return NextResponse.json({ error: 'Sem permissão' }, { status: 403 })

    const { data, error } = await db()
      .from('checklists_futuros')
      .select('id, titulo')
      .eq('empresa_id', empresaId)
      .order('created_at', { ascending: false })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json(data || [])
  }

  // Todos os checklists das empresas do aluno autenticado
  const { data: empresas } = await db()
    .from('empresas')
    .select('id')
    .eq('aluno_id', alunoId)

  const empresaIds = (empresas || []).map((e: { id: string }) => e.id)
  if (empresaIds.length === 0) return NextResponse.json([])

  const { data, error } = await db()
    .from('checklists_futuros')
    .select('*, empresas(nome_fantasia), colaboradores(nome)')
    .in('empresa_id', empresaIds)
    .order('created_at', { ascending: false })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data || [])
}

// DELETE ?id=X → exclui o checklist (com itens e respostas) do aluno autenticado
export async function DELETE(request: NextRequest) {
  const alunoId = getAlunoId(request)
  if (!alunoId) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  const id = new URL(request.url).searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'id obrigatório' }, { status: 400 })

  const supabase = db()

  const { data: checklist, error: findError } = await supabase
    .from('checklists_futuros')
    .select('id, aluno_id, empresa_id')
    .eq('id', id)
    .maybeSingle()

  if (findError) return NextResponse.json({ error: findError.message }, { status: 500 })
  if (!checklist) return NextResponse.json({ error: 'Checklist não encontrado' }, { status: 404 })

  // Dono direto (mesmo critério da listagem) ou dono da empresa do checklist
  let permitido = String(checklist.aluno_id) === alunoId
  if (!permitido && checklist.empresa_id) {
    const { data: empresa } = await supabase
      .from('empresas')
      .select('id')
      .eq('id', checklist.empresa_id)
      .eq('aluno_id', alunoId)
      .maybeSingle()
    permitido = !!empresa
  }
  if (!permitido) return NextResponse.json({ error: 'Sem permissão' }, { status: 403 })

  const { data: itens, error: itensError } = await supabase
    .from('checklist_futuro_itens')
    .select('id')
    .eq('checklist_futuro_id', id)
  if (itensError) return NextResponse.json({ error: itensError.message }, { status: 500 })
  const itemIds = (itens || []).map((i: { id: string }) => i.id)

  // A ordem importa por causa das chaves estrangeiras: ações e respostas
  // apontam para os itens, então precisam ser tratadas antes deles.
  // As ações corretivas são preservadas, apenas desvinculadas.
  const etapas = [
    () => supabase.from('acoes_corretivas').update({ checklist_id: null, item_id: null }).eq('checklist_id', id),
    () => itemIds.length > 0
      ? supabase.from('acoes_corretivas').update({ item_id: null }).in('item_id', itemIds)
      : null,
    () => supabase.from('checklist_respostas').delete().eq('checklist_futuro_id', id),
    () => supabase.from('checklist_futuro_itens').delete().eq('checklist_futuro_id', id),
    () => supabase.from('checklists_futuros').delete().eq('id', id),
  ]

  for (const etapa of etapas) {
    const resultado = await etapa()
    if (resultado?.error) {
      logger.error('excluir-checklist', 'Falha ao excluir checklist', { id, error: resultado.error.message })
      return NextResponse.json({ error: `Erro ao excluir checklist: ${resultado.error.message}` }, { status: 500 })
    }
  }

  return NextResponse.json({ success: true })
}
