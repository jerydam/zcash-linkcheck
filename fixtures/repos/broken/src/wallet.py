# Talks to zcashd over RPC.
def balance(rpc, addr):
    return rpc.z_getbalance(addr)


def total(rpc):
    return rpc.getbalance()
