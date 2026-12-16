import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import solc from 'solc';

export function compileSilentTerms() {
  const source = readFileSync(new URL('SilentTerms.sol', import.meta.url), 'utf8');
  const output = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity',
    sources: { 'SilentTerms.sol': { content: source } },
    settings: {
      optimizer: { enabled: true },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
    },
  }), { import: path => ({ contents: readFileSync(new URL('node_modules/' + path, import.meta.url), 'utf8') }) }));
  const errors = (output.errors ?? []).filter(issue => issue.severity === 'error');
  if (errors.length) throw new Error(errors.map(issue => issue.formattedMessage).join('\n'));
  const contract = output.contracts?.['SilentTerms.sol']?.SilentTerms;
  if (!contract?.evm.bytecode.object) throw new Error('Bytecode SilentTerms tidak tersedia.');
  return contract;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const contract = compileSilentTerms();
  const directory = new URL('.generated/', import.meta.url);
  mkdirSync(directory, { recursive: true });
  writeFileSync(new URL('SilentTerms.json', directory), JSON.stringify({
    bytecode: '0x' + contract.evm.bytecode.object,
  }));
}
