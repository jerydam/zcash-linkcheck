// Talks to bitcoind.
const rpc = require("./rpc");
module.exports = {
  balance: () => rpc.call("getbalance", []),
  send: (a, n) => rpc.call("sendtoaddress", [a, n]),
  address: () => rpc.getnewaddress(),
  list: () => rpc.call("listunspent"),
  raw: (i, o) => rpc.createrawtransaction(i, o),
};
