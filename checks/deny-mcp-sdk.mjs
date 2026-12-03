// Test-only ESM resolver hook: deny the MCP SDK while leaving normal
// dependencies (notably zod) resolvable. Used to prove native separation.
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@modelcontextprotocol/server' || specifier.startsWith('@modelcontextprotocol/')) {
    const error = new Error('MCP SDK resolution denied by test preload');
    error.code = 'ERR_MCP_SDK_DENIED';
    throw error;
  }
  return nextResolve(specifier, context);
}
