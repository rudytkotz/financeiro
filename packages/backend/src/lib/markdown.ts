/** Escapa caracteres especiais do Markdown (legado) do Telegram em texto do usuário. */
export function escapeMarkdown(text: string): string {
  return text.replace(/([_*`[])/g, '\\$1')
}
