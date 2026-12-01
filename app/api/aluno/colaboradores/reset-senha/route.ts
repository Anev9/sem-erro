import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-admin'
import { getAlunoId } from '@/lib/auth'
import { resetarSenhaColaborador } from '@/lib/reset-senha-colaborador'

// POST body: { colaborador_id } — reseta a senha para a senha padrão definida em COLABORADOR_DEFAULT_PASSWORD
export async function POST(request: NextRequest) {
  try {
    const alunoId = getAlunoId(request)
    if (!alunoId) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

    const { colaborador_id } = await request.json()
    if (!colaborador_id) {
      return NextResponse.json({ error: 'colaborador_id é obrigatório' }, { status: 400 })
    }

    const supabase = createAdminClient()

    const { data: colaborador, error: findError } = await supabase
      .from('colaboradores')
      .select('id, auth_id, email, empresa_id')
      .eq('id', colaborador_id)
      .maybeSingle()

    if (findError || !colaborador) {
      return NextResponse.json({ error: 'Colaborador não encontrado' }, { status: 404 })
    }

    // Verificar que o colaborador pertence a uma empresa do aluno autenticado
    const { data: empresa } = await supabase
      .from('empresas')
      .select('id')
      .eq('id', colaborador.empresa_id)
      .eq('aluno_id', alunoId)
      .single()

    if (!empresa) {
      return NextResponse.json({ error: 'Sem permissão para resetar a senha deste colaborador' }, { status: 403 })
    }

    const resultado = await resetarSenhaColaborador(supabase, colaborador)
    if (!resultado.ok) return NextResponse.json({ error: resultado.erro }, { status: 500 })

    return NextResponse.json({ success: true })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro interno'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
