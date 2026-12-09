/* Deploy the Field Season Expeditions contract to Robinhood Chain mainnet.

     RPC_URL=https://... DEPLOYER_KEY=0x... node contracts/deploy-expeditions.js

   Everything else is fixed for this world and checked against the chain before anything is sent:
     - the token is PRIMORDIAL at TOKEN, launched in LAUNCH_BLOCK (the world's genesis is that block's time)
     - the sequencer is the one the FossilRecord contract already trusts
     - expeditions open at the sunrise of FIELD_DAY (genesis + FIELD_DAY days), matching the engine's rules
   Keys come from the environment (or a deploy.env file beside this script) and are never written anywhere.
   Prints the address to set as EXPEDITIONS for the sequencer. */
'use strict';
const fs = require('fs'), path = require('path'), solc = require('solc'), { ethers } = require('ethers');

for (const f of [path.join(__dirname, 'deploy.env'), path.join(process.cwd(), 'deploy.env')]) if (fs.existsSync(f))
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) { const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; }

const TOKEN = process.env.TOKEN || '0x8737ca3d8395833124253c6657b296d8086b639e';
const RECORD = process.env.RECORD || '0x68e69a54d12dFD11087729A21EBB9040287Ea421';
const LAUNCH_BLOCK = +(process.env.LAUNCH_BLOCK || 132747877);
const FIELD_DAY = +(process.env.FIELD_DAY || 4);

(async () => {
  for (const k of ['RPC_URL', 'DEPLOYER_KEY']) if (!process.env[k]) throw new Error(k + ' is not set');
  const provider = new ethers.JsonRpcProvider(process.env.RPC_URL.split(',')[0].trim());
  const { chainId } = await provider.getNetwork();
  if (chainId !== 4663n) throw new Error(`RPC is chain ${chainId}, expected Robinhood Chain mainnet (4663)`);
  const token = new ethers.Contract(TOKEN, ['function symbol() view returns (string)'], provider);
  if ((await token.symbol()) !== 'PRIMORDIAL') throw new Error('the token at ' + TOKEN + ' is not PRIMORDIAL');
  const record = new ethers.Contract(RECORD, ['function sequencer() view returns (address)'], provider);
  const sequencer = await record.sequencer();
  const genesis = (await provider.getBlock(LAUNCH_BLOCK)).timestamp;
  const opensAt = genesis + FIELD_DAY * 86400;
  if (opensAt <= Math.floor(Date.now() / 1000) + 600) throw new Error(`opening time ${new Date(opensAt * 1000).toISOString()} is not safely in the future`);
  const wallet = new ethers.Wallet(process.env.DEPLOYER_KEY, provider);
  console.log(`deploying Expeditions from ${wallet.address} (balance ${ethers.formatEther(await provider.getBalance(wallet.address))} ETH)`);
  console.log(`  token ${TOKEN} (PRIMORDIAL), sequencer ${sequencer} (from FossilRecord)`);
  console.log(`  opens at ${new Date(opensAt * 1000).toISOString()} (sunrise of day ${FIELD_DAY})`);

  const src = { 'Expeditions.sol': { content: fs.readFileSync(path.join(__dirname, 'Expeditions.sol'), 'utf8') } };
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: src, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'shanghai', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
  const errs = (out.errors || []).filter(e => e.severity === 'error'); if (errs.length) throw new Error(errs.map(e => e.formattedMessage).join('\n'));
  const C = out.contracts['Expeditions.sol'].Expeditions;
  const c = await new ethers.ContractFactory(C.abi, '0x' + C.evm.bytecode.object, wallet).deploy(TOKEN, sequencer, opensAt);
  await c.waitForDeployment();
  const addr = await c.getAddress();
  // read it back: what is on-chain must be what we meant
  const [t, s, o, ow] = await Promise.all([c.token(), c.sequencer(), c.opensAt(), c.owner()]);
  if (t.toLowerCase() !== TOKEN.toLowerCase() || s !== sequencer || Number(o) !== opensAt || ow !== wallet.address) throw new Error('deployed contract does not read back as configured');
  console.log(`  Expeditions: ${addr}`);
  fs.writeFileSync(path.join(process.cwd(), 'deployed-expeditions.json'), JSON.stringify({ network: 'mainnet', expeditions: addr, token: TOKEN, sequencer, opensAt, opensAtIso: new Date(opensAt * 1000).toISOString(), fieldDay: FIELD_DAY, owner: wallet.address, tx: c.deploymentTransaction().hash, at: new Date().toISOString() }, null, 2));
  console.log(`\nset for the sequencer:\n  EXPEDITIONS=${addr}\n  FIELD_SEASON_DAY=${FIELD_DAY}`);
})().catch(e => { console.error(e.message); process.exit(1); });
