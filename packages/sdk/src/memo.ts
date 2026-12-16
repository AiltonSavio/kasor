/**
 * The longest Quote memo, in bytes, the program accepts where nothing stricter applies: a Core Draw and a Pack Split
 * confirmation of a Core, pNFT or Legacy NFT Card. The program's `MEMO_MAX_LEN`.
 */
export const MEMO_MAX_LEN = 256;

/**
 * The longest Quote memo, in bytes, of a Card whose Settle shares its packet with a Token Metadata or Bubblegum transfer:
 * every pNFT, Legacy NFT and compressed Draw and Settle, and a compressed Pack Split confirmation. The program's
 * `SHARED_PACKET_MEMO_MAX_LEN`.
 */
export const SHARED_PACKET_MEMO_MAX_LEN = 100;
