/** The memo a Squads v4 vault executes to name the wallet that manages `mint`'s page (docs/adr/0021). */
export const claimMemo = (mint: string, delegate: string) => `kasor:claim:v1:${mint}:${delegate}`;
