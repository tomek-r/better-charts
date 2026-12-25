import type { AccountSnapshot } from '../../src/shared/bridge/types';

/** The account every harness scenario starts from. */
export const DEMO_ACCOUNT: AccountSnapshot = {
  accountLogin: '001234',
  brokerServer: 'Broker-Demo',
  currency: 'USD',
  currencyDigits: 2,
  balance: '1000.00',
  equity: '1000.00',
  margin: '0.00',
  freeMargin: '1000.00',
  marginLevel: '0',
  leverage: 100,
  marginMode: 0,
  tradeAllowed: true,
  expertAllowed: true,
  accountTradeMode: 0,
  accountTradeModeName: 'demo',
};
