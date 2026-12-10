/**
 * Typed data, on its way from the server to the wallet that signs it.
 *
 * The server prepares the agent approval and writes it the way its encoder
 * does. The browser's wallet signs it through eth_signTypedData_v4. This puts
 * one into the other without changing what is signed.
 */

/**
 * Typed data in the shape eth_signTypedData_v4 takes.
 *
 * The server sends the chain id the way its encoder writes it, a hex string,
 * and a salt field the message does not use. A wallet compares the chain id to
 * its own as a number and some refuse a domain field the types do not list,
 * so both are put in the form every wallet accepts. Neither changes the hash.
 */
export function forWallet(typed) {
  const domain = { ...typed.domain }
  delete domain.salt
  if (typeof domain.chainId === 'string') domain.chainId = parseInt(domain.chainId, 16)
  return { ...typed, domain }
}
