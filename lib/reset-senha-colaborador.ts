import type { SupabaseClient } from '@supabase/supabase-js'

export const COLABORADOR_DEFAULT_PASSWORD = process.env.COLABORADOR_DEFAULT_PASSWORD || ''

interface ColaboradorParaReset {
  id: string
  auth_id: string | null
  email: string | null
}

// Reseta a senha do colaborador para COLABORADOR_DEFAULT_PASSWORD.
// A permissão (dono da empresa ou admin) deve ser verificada por quem chama.
export async function resetarSenhaColaborador(
  supabase: SupabaseClient,
  colaborador: ColaboradorParaReset
): Promise<{ ok: true } | { ok: false; erro: string }> {
  if (!COLABORADOR_DEFAULT_PASSWORD) {
    return { ok: false, erro: 'Senha padrão não configurada no servidor (variável COLABORADOR_DEFAULT_PASSWORD ausente).' }
  }

  const emailNorm = String(colaborador.email || '').toLowerCase().trim()

  // Encontra (ou cria) a conta no Supabase Auth pelo e-mail e vincula o auth_id.
  // O login autentica pelo e-mail, então a senha precisa ser trocada exatamente
  // na conta Auth desse e-mail — não confiar cegamente no auth_id salvo.
  let existingAuthUser: { id: string } | undefined

  // 1. auth_id salvo, desde que o e-mail da conta bata com o do colaborador
  if (colaborador.auth_id) {
    const { data: byId } = await supabase.auth.admin.getUserById(colaborador.auth_id)
    if (byId?.user?.email?.toLowerCase() === emailNorm) existingAuthUser = byId.user
  }

  // 2. busca paginada por e-mail (case-insensitive)
  for (let page = 1; !existingAuthUser && page <= 50; page++) {
    const { data: listData } = await supabase.auth.admin.listUsers({ page, perPage: 1000 })
    const users = listData?.users ?? []
    existingAuthUser = users.find((u) => u.email?.toLowerCase() === emailNorm)
    if (users.length < 1000) break
  }

  let authId: string
  if (existingAuthUser) {
    authId = existingAuthUser.id
  } else {
    const { data: created, error: createError } = await supabase.auth.admin.createUser({
      email: emailNorm,
      password: COLABORADOR_DEFAULT_PASSWORD,
      email_confirm: true,
      user_metadata: { role: 'colaborador' },
    })
    if (createError) return { ok: false, erro: 'Erro ao criar conta: ' + createError.message }
    authId = created.user!.id
  }

  if (authId !== colaborador.auth_id) {
    await supabase.from('colaboradores').update({ auth_id: authId }).eq('id', colaborador.id)
  }

  const { error: updateError } = await supabase.auth.admin.updateUserById(authId, {
    password: COLABORADOR_DEFAULT_PASSWORD,
  })
  if (updateError) return { ok: false, erro: updateError.message }

  return { ok: true }
}
