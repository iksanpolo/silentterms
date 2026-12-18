import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import solc from 'solc';

const root = dirname(fileURLToPath(import.meta.url));

function findImports(importPath) {
  const candidates = [
    resolve(root, importPath),
    resolve(root, 'node_modules', importPath),
  ];
  for (const candidate of candidates) {
    try {
      return { contents: readFileSync(candidate, 'utf8') };
    } catch {}
  }
  return { error: `File not found: ${importPath}` };
}

export function compileSettlementContracts() {
  const input = {
    language: 'Solidity',
    sources: {
      'ConfidentialUSDT.sol': { content: readFileSync(resolve(root, 'ConfidentialUSDT.sol'), 'utf8') },
      'SilentTermsSettlement.sol': { content: readFileSync(resolve(root, 'SilentTermsSettlement.sol'), 'utf8') },
      'SilentTermsEscrow.sol': { content: readFileSync(resolve(root, 'SilentTermsEscrow.sol'), 'utf8') },
    },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: 'cancun',
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
    },
  };
  const output = JSON.parse(solc.compile(JSON.stringify(input), { import: findImports }));
  const errors = (output.errors ?? []).filter(item => item.severity === 'error');
  if (errors.length) {
    throw new Error(errors.map(item => item.formattedMessage).join('\n'));
  }
  const cusdt = output.contracts['ConfidentialUSDT.sol'].ConfidentialUSDT;
  const settlement = output.contracts['SilentTermsSettlement.sol'].SilentTermsSettlement;
  const escrow = output.contracts['SilentTermsEscrow.sol'].SilentTermsEscrow;
  mkdirSync(resolve(root, '.generated'), { recursive: true });
  writeFileSync(
    resolve(root, '.generated/ConfidentialUSDT.json'),
    JSON.stringify({ abi: cusdt.abi, bytecode: '0x' + cusdt.evm.bytecode.object }, null, 2),
  );
  writeFileSync(
    resolve(root, '.generated/SilentTermsSettlement.json'),
    JSON.stringify({ abi: settlement.abi, bytecode: '0x' + settlement.evm.bytecode.object }, null, 2),
  );
  writeFileSync(
    resolve(root, '.generated/SilentTermsEscrow.json'),
    JSON.stringify({ abi: escrow.abi, bytecode: '0x' + escrow.evm.bytecode.object }, null, 2),
  );
  return { cusdt, settlement, escrow };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { cusdt, settlement, escrow } = compileSettlementContracts();
  console.log('Compiled ConfidentialUSDT (bytecode bytes:', cusdt.evm.bytecode.object.length / 2, ')');
  console.log('Compiled SilentTermsSettlement (bytecode bytes:', settlement.evm.bytecode.object.length / 2, ')');
  console.log('Compiled SilentTermsEscrow (bytecode bytes:', escrow.evm.bytecode.object.length / 2, ')');
}
