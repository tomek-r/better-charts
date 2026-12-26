import type { AccountSnapshot } from '../../src/shared/bridge/types';
import { accountOf } from './tradingData';

/** The traded account 50123456 on Broker-Demo as the bridge reports it: equity above balance and margin in use. */
export const TRADED_ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  currency: 'USD',
  balance: '10000.00',
  equity: '10050.00',
  margin: '500.00',
  freeMargin: '9550.00',
  marginLevel: '2010.00',
  leverage: 100,
  marginMode: 2,
  tradeAllowed: true,
  expertAllowed: true,
  currencyDigits: undefined,
});
