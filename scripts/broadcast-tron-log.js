#!/usr/bin/env node
'use strict';

/**
 * 调用 TRON 存证合约 log(bytes32,string)，广播交易并产生 Log 事件。
 * 预检：TRON_OWNER_ADDRESS=T... node broadcast-tron-log.js --dry-run "内容"
 * 广播：TRON_PRIVATE_KEY=... node broadcast-tron-log.js "内容"
 */

const crypto = require('node:crypto');
const { TronWeb } = require('tronweb');

const CONTRACT = process.env.TRON_CONTRACT || 'TD4F4z7z8KL3Z5JLoCnF9qMkorx54sjaJy';
const FULL_HOST = process.env.TRON_FULL_HOST || 'https://api.trongrid.io';
const FEE_LIMIT = 100_000_000;

const LOG_ABI = {
  name: 'log',
  type: 'function',
  stateMutability: 'nonpayable',
  inputs: [
    { name: 'ref', type: 'bytes32' },
    { name: 'data', type: 'string' },
  ],
  outputs: [],
};

function parseArgs(argv) {
  const options = { dryRun: false, ref: null, text: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--ref') {
      options.ref = argv[++i];
      if (!options.ref) throw new Error('--ref 后需要 64 位十六进制值');
    } else if (arg === '--help' || arg === '-h') options.help = true;
    else options.text.push(arg);
  }
  options.data = options.text.join(' ');
  return options;
}

function printUsage() {
  console.log(`用法：
  node broadcast-tron-log.js [--ref <64位hex>] [--dry-run] "要写入的存证内容"

环境变量：
  TRON_OWNER_ADDRESS  预检用的调用地址（无私钥时必填）
  TRON_PRIVATE_KEY    实际广播所需私钥，仅通过环境变量传入
  TRON_FULL_HOST      可选，默认 https://api.trongrid.io
  TRON_CONTRACT       可选，默认 ${CONTRACT}`);
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitForConfirmation(tw, txid) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await sleep(3000);
    const info = await tw.trx.getTransactionInfo(txid);
    if (info && Object.keys(info).length > 0) return info;
  }
  throw new Error(`交易已广播，但 60 秒内未查到确认信息，请手动核查：${txid}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.data) {
    printUsage();
    process.exitCode = args.help ? 0 : 1;
    return;
  }

  const ref = (args.ref || crypto.createHash('sha256').update(args.data, 'utf8').digest('hex'))
    .replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{64}$/.test(ref)) {
    throw new Error('ref 必须是 32 字节，即 64 位十六进制字符串');
  }

  const privateKey = process.env.TRON_PRIVATE_KEY;
  if (!args.dryRun && !privateKey) {
    throw new Error('实际广播需要设置 TRON_PRIVATE_KEY；仅预检请使用 --dry-run');
  }

  const tw = new TronWeb({
    fullHost: FULL_HOST,
    ...(privateKey ? { privateKey } : {}),
  });
  const owner = privateKey ? tw.defaultAddress.base58 : process.env.TRON_OWNER_ADDRESS;
  if (!owner) throw new Error('缺少调用地址：请设置 TRON_OWNER_ADDRESS 或 TRON_PRIVATE_KEY');

  console.log(`网络：${FULL_HOST}`);
  console.log(`合约：${CONTRACT}`);
  console.log(`调用方：${owner}`);
  console.log(`ref：${ref}`);
  console.log(`内容：${args.data}`);
  console.log(`内容字节数：${Buffer.byteLength(args.data, 'utf8')}`);

  const wrapper = await tw.transactionBuilder.triggerSmartContract(
    CONTRACT,
    'log(bytes32,string)',
    {
      feeLimit: FEE_LIMIT,
      callValue: 0,
      funcABIV2: LOG_ABI,
      parametersV2: [`0x${ref}`, args.data],
      txLocal: true,
    },
    [],
    owner
  );
  if (!wrapper.result?.result) throw new Error(`构造交易失败：${JSON.stringify(wrapper)}`);

  if (args.dryRun) {
    console.log(`预检通过，未签名、未广播。待签名 txID：${wrapper.transaction.txID}`);
    return;
  }

  const account = await tw.trx.getAccount(owner);
  const balanceTrx = (account.balance || 0) / 1e6;
  console.log(`调用方余额：${balanceTrx} TRX`);
  if ((account.balance || 0) < 1_000_000) {
    throw new Error('余额不足 1 TRX，无法覆盖本次合约调用的带宽/能量费用；未签名、未广播');
  }

  const signed = await tw.trx.sign(wrapper.transaction);
  const broadcast = await tw.trx.sendRawTransaction(signed);
  if (!broadcast.result) throw new Error(`广播失败：${JSON.stringify(broadcast)}`);

  const txid = broadcast.txid || signed.txID;
  console.log(`已广播：https://tronscan.org/#/transaction/${txid}`);

  const info = await waitForConfirmation(tw, txid);
  const result = info.receipt?.result;
  if (result && result !== 'SUCCESS') {
    throw new Error(`合约执行失败（${result}）：${JSON.stringify(info)}`);
  }
  console.log(`执行成功，区块：${info.blockNumber}，手续费：${(info.fee || 0) / 1e6} TRX`);
  console.log('Log 事件：');
  console.log(JSON.stringify(info.log || [], null, 2));
}

main().catch(error => {
  console.error(`错误：${error.message}`);
  process.exitCode = 1;
});
