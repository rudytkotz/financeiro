import type { ZodTypeAny, infer as ZodInfer } from 'zod'

/**
 * Valida um valor contra um schema Zod e retorna o dado tipado.
 * Em caso de falha, lança `ZodError`, que é convertido em 422 pelo
 * error handler global (ver `lib/errorHandler.ts`).
 *
 * Aceita schemas com transformação (entrada diferente da saída).
 *
 * Uso nas rotas:
 *   const body = parse(createTransactionSchema, request.body)
 */
export function parse<S extends ZodTypeAny>(schema: S, data: unknown): ZodInfer<S> {
  return schema.parse(data)
}
