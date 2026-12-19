import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { z } from 'zod'

export type Authenticate = (request: Request) => Promise<string | null>

// Somente chaves assimétricas do emissor configurado. Não usar metadados
// editáveis de usuário como fonte de autorização.
export function supabaseAuth(url: string, getKey?: JWTVerifyGetKey): Authenticate {
  const project = new URL(url)
  if (project.protocol !== 'https:' || project.origin !== url) throw new Error('Invalid Supabase origin')
  const issuer = project.origin + '/auth/v1'
  const jwks = getKey ?? createRemoteJWKSet(new URL(issuer + '/.well-known/jwks.json'))
  return async (request) => {
    const header = request.headers.get('authorization')
    if (!header?.startsWith('Bearer ') || header.length > 8192) return null
    try {
      const { payload } = await jwtVerify(header.slice(7), jwks, {
        algorithms: ['ES256', 'RS256'],
        issuer,
        audience: 'authenticated',
        requiredClaims: ['exp', 'iat', 'sub'],
      })
      if (
        payload.role !== 'authenticated' ||
        payload.aal !== 'aal2' ||
        payload.is_anonymous !== false ||
        !z.uuid().safeParse(payload.sub).success
      )
        return null
      return payload.sub!
    } catch {
      return null
    }
  }
}
