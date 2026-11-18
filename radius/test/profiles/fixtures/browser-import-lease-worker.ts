import { BrowserImportReceiptStore } from '../../../src/main/features/profiles/import/browser-import-receipts'

new BrowserImportReceiptStore(process.argv[2]).acquireLease()
process.stdout.write('leased\n')
setInterval(() => {}, 1000)
