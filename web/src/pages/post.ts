import { parseEther, isAddress, type Address, type Hex } from 'viem';
import { ARENA_ABI, PROCESSOR_ABI, circuitInfo, ownerOf } from '../chain';
import { config } from '../config';
import { connect, currentAccount, send } from '../wallet';
import { callout, h, pageHead } from '../ui';

export function postPage(root: HTMLElement): void {
  root.append(
    pageHead('upload', 'Post a chip', 'Put a prize on a chip you taped out on TapeOut. If nobody cracks it by the deadline, the prize comes back to you.', 'mint'),
    callout('clock', 'Want to give away one bit at a time? Use the command-line tool in the repo. It keeps your hint secrets off the web.'),
  );
  const field = (label: string, el: HTMLElement, help?: string) => h('label', { class: 'row' }, h('span', { style: 'min-width:190px' }, label), el, help ? h('span', { class: 'muted' }, help) : null);
  const processor = h('input', { class: 'wide', placeholder: '0x… processor contract of your chip' });
  const circuitId = h('input', { placeholder: 'circuit id' });
  const mode = h('select', {}, h('option', { value: '0' }, 'Crackme: find an input that outputs 1'), h('option', { value: '1' }, 'Locked chip: find the key'));
  const oracleProcessor = h('input', { class: 'wide', placeholder: '0x… processor of the unlocked reference chip' });
  const oracleId = h('input', { placeholder: 'reference circuit id' });
  const dataBits = h('input', { placeholder: 'data input bits' });
  const challenges = h('input', { value: '16' });
  const days = h('input', { value: '7' });
  const gasCap = h('input', { value: '5000000' });
  const prize = h('input', { value: '0.01' });
  const seed = h('input', { class: 'wide', placeholder: '0x… 32-byte commitment to how you generated the chip (optional)' });
  const nft = h('input', { type: 'checkbox' });
  const lockedOnly = h('div', {}, field('Reference processor', oracleProcessor), field('Reference circuit id', oracleId), field('Data input bits', dataBits), field('Random checks per answer', challenges, '1 to 64'));
  const syncMode = () => (lockedOnly.style.display = mode.value === '1' ? '' : 'none');
  mode.addEventListener('change', syncMode);
  syncMode();

  const out = h('div', { class: 'out' }, 'Fill in the form. Nothing is sent until you confirm in your wallet.');
  const btn = h('button', {}, 'Post the bounty');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      const who = currentAccount() ?? (await connect());
      if (!isAddress(processor.value.trim())) throw new Error('Processor is not a valid address.');
      const proc = processor.value.trim() as Address;
      const cid = BigInt(circuitId.value || 'x');
      const info = await circuitInfo(proc, cid);
      const m = Number(mode.value);
      let keyBits = info.nIn;
      let db = 0;
      let op: Address = '0x0000000000000000000000000000000000000000';
      let oid = 0n;
      if (m === 1) {
        if (!isAddress(oracleProcessor.value.trim())) throw new Error('Reference processor is not a valid address.');
        op = oracleProcessor.value.trim() as Address;
        oid = BigInt(oracleId.value || 'x');
        db = Number(dataBits.value);
        keyBits = info.nIn - db;
        if (!(db > 0 && keyBits > 0)) throw new Error(`The chip has ${info.nIn} inputs. Data bits must be between 1 and ${info.nIn - 1}.`);
      }
      const deadline = BigInt(Math.floor(Date.now() / 1000 + Number(days.value) * 86400));
      const seedHex = (seed.value.trim() || '0x' + '00'.repeat(32)) as Hex;
      if (nft.checked) {
        if ((await ownerOf(proc, cid)).toLowerCase() !== who.toLowerCase()) throw new Error('You do not own this chip NFT, so you cannot deposit it.');
        out.textContent = 'Step 1 of 2: approve the arena to hold your chip NFT…';
        await send(proc, PROCESSOR_ABI, 'approve', [config().arena, cid]);
      }
      out.textContent = 'Confirm the bounty in your wallet…';
      const p = {
        processor: proc,
        circuitId: cid,
        mode: m,
        oracleProcessor: op,
        oracleId: oid,
        dataBits: db,
        keyBits: m === 1 ? keyBits : 0,
        challenges: m === 1 ? Number(challenges.value) : 0,
        deadline,
        evalGasCap: Number(gasCap.value),
        depositNft: nft.checked,
        season: 1,
        seedCommitment: seedHex,
        hintCommits: [] as Hex[],
        hintInterval: 0,
      };
      const r = await send(config().arena, ARENA_ABI, 'createBounty', [p], parseEther(prize.value));
      out.textContent = `Posted in block ${r.blockNumber}. It will show on the arena now.`;
    } catch (e) {
      const msg = e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : String(e);
      out.textContent = msg.split('\n')[0]!.slice(0, 300);
    }
    btn.disabled = false;
  });

  root.append(
    h(
      'div',
      { class: 'card' },
      field('Chip processor', processor),
      field('Circuit id', circuitId),
      field('Type', mode),
      lockedOnly,
      field(`Prize (${config().nativeSymbol})`, prize),
      field('Days until deadline', days, 'up to 365'),
      field('Gas cap per chip run', gasCap),
      field('Seed commitment', seed),
      h('label', { class: 'row' }, nft, 'Also give the chip NFT to whoever cracks it'),
      btn,
      out,
    ),
  );
}
