import { NextRequest, NextResponse } from 'next/server'
import { isAdmin } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase-admin'
import { logger } from '@/lib/logger'
import { resetarSenhaColaborador } from '@/lib/reset-senha-colaborador'

// POST body: { colaborador_id } — admin reseta a senha de qualquer colaborador
// para a senha padrão (COLABORADOR_DEFAULT_PASSWORD)
export async function POST(request: NextRequest) {
  try {
    if (!(await isAdmin(request))) {
      return NextResponse.json({ error: 'Acesso restrito a administradores' }, { status: 403 })
    }

    const { colaborador_id } = await request.json()
    if (!colaborador_id) {
      return NextResponse.json({ error: 'colaborador_id é obrigatório' }, { status: 400 })
    }

    const supabase = createAdminClient()

    const { data: colaborador, error: findError } = await supabase
      .from('colaboradores')
      .select('id, auth_id, email')
      .eq('id', colaborador_id)
      .maybeSingle()

    if (findError || !colaborador) {
      return NextResponse.json({ error: 'Colaborador não encontrado' }, { status: 404 })
    }

    const resultado = await resetarSenhaColaborador(supabase, colaborador)
    if (!resultado.ok) return NextResponse.json({ error: resultado.erro }, { status: 500 })

    logger.warn('admin-reset-senha', 'Senha de colaborador resetada pelo admin', { colaborador_id })
    return NextResponse.json({ success: true })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro interno'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
