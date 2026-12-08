/* Deploy Primordial's on-chain record to Robinhood Chain (testnet first).

     NETWORK=testnet RPC_URL=https://... DEPLOYER_KEY=0x... SEQUENCER=0x<sequencer address> \
       node contracts/deploy.js [--fund 0.005]

   Steps: FossilRecord → D20RandomnessAdapter(coordinator, record) → record.setRandomnessSource(adapter)
          → record.startWorld(tag, genesisHash from the engine) → optionally fund the adapter for VRF fees.
   Keys come from the environment only and are never written anywhere. Prints the addresses to put in the
   sequencer's environment (RECORD=...). */
'use strict';
const fs = require('fs'), path = require('path'), solc = require('solc'), { ethers } = require('ethers');
const E = require('../engine.js');

const NETS = {
  testnet: { chainId: 46630n, coordinator: '0x2f26513DE4Ed388947f5d22FD395D5E06f472f05', tag: 'primordial-testnet' },
  'mainnet-test': { chainId: 4663n, coordinator: '0xEc8b95B168c87294c45727Bd2ac903d09316D132', tag: 'primordial-mainnet-test' },
  mainnet: { chainId: 4663n, coordinator: '0xEc8b95B168c87294c45727Bd2ac903d09316D132', tag: 'primordial-age-1' }
};
// settings can also come from a deploy.env file next to this script (KEY=value lines); it stays on your computer
for (const f of [path.join(__dirname, 'deploy.env'), path.join(process.cwd(), 'deploy.env')]) if (fs.existsSync(f))
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) { const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; }
const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };

function compile() {
  const dir = __dirname, sources = {};
  for (const f of ['FossilRecord.sol', 'D20RandomnessAdapter.sol']) sources[f] = { content: fs.readFileSync(path.join(dir, f), 'utf8') };
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'shanghai', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
  const errs = (out.errors || []).filter(e => e.severity === 'error'); if (errs.length) throw new Error(errs.map(e => e.formattedMessage).join('\n'));
  const C = {}; for (const f in out.contracts) for (const n in out.contracts[f]) C[n] = { abi: out.contracts[f][n].abi, bin: '0x' + out.contracts[f][n].evm.bytecode.object };
  return C;
}

(async () => {
  const net = NETS[process.env.NETWORK || ''];
  if (!net) throw new Error('NETWORK must be testnet, mainnet-test or mainnet');
  for (const k of ['RPC_URL', 'DEPLOYER_KEY', 'SEQUENCER']) if (!process.env[k]) throw new Error(k + ' is not set');
  const provider = new ethers.JsonRpcProvider(process.env.RPC_URL.split(',')[0].trim()); // contract calls use the first endpoint
  const { chainId } = await provider.getNetwork();
  if (chainId !== net.chainId) throw new Error(`RPC is chain ${chainId}, expected ${net.chainId} (${process.env.NETWORK})`);
  if ((await provider.getCode(net.coordinator)) === '0x') throw new Error('no VRF coordinator at ' + net.coordinator);
  const wallet = new ethers.Wallet(process.env.DEPLOYER_KEY, provider);
  console.log(`deploying to ${process.env.NETWORK} from ${wallet.address}, balance ${ethers.formatEther(await provider.getBalance(wallet.address))} ETH`);

  const C = compile();
  const dep = async (name, a) => { const c = await new ethers.ContractFactory(C[name].abi, C[name].bin, wallet).deploy(...a); await c.waitForDeployment(); console.log(`  ${name}: ${await c.getAddress()}`); return c; };
  const record = await dep('FossilRecord', [process.env.SEQUENCER, wallet.address]); // placeholder source, replaced below
  const adapter = await dep('D20RandomnessAdapter', [net.coordinator, await record.getAddress()]);
  await (await record.setRandomnessSource(await adapter.getAddress())).wait();
  const genesis = new E.World({ seed: 7, ticksPerDay: 1500 }).genesisHash;
  await (await record.startWorld(net.tag, '0x' + genesis.replace(/^0x/, ''))).wait();
  console.log(`  world started: ${net.tag}, genesis ${genesis}`);
  const fund = opt('fund', process.env.FUND_ADAPTER);
  if (fund) { await (await wallet.sendTransaction({ to: await adapter.getAddress(), value: ethers.parseEther(fund) })).wait(); console.log(`  adapter funded with ${fund} ETH for VRF fees`); }
  // public addresses only (no key), read back by the launch script
  fs.writeFileSync(path.join(process.cwd(), 'deployed.json'), JSON.stringify({ network: process.env.NETWORK, tag: net.tag, record: await record.getAddress(), adapter: await adapter.getAddress(), owner: wallet.address, sequencer: process.env.SEQUENCER, genesis, at: new Date().toISOString() }, null, 2));
  console.log(`\nset in the sequencer's environment:\n  RECORD=${await record.getAddress()}\n  (adapter ${await adapter.getAddress()}: keep it funded; the owner can withdraw)`);
})().catch(e => { console.error(e.message); process.exit(1); });
