import { Config } from './src/config.js'
import { installFallback } from './src/fallback.js'

export const name = 'dsh-fallback-models'
export const inject = ['llm']
export { Config }

export function apply(ctx, config) {
  installFallback(ctx, config)
}
