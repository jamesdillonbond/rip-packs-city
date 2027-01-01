import sys,json,base64,time,sqlite3,threading,queue,requests
from concurrent.futures import ThreadPoolExecutor
S,E,CON=int(sys.argv[1]),int(sys.argv[2]),int(sys.argv[3]); LIM=float(sys.argv[4]) if len(sys.argv)>4 else 1e9
B="https://rest-mainnet.onflow.org/v1/events"
D={"0xe1f2a091f7bb5245","0xb6f2481eba4df97b","0xfa57101aa0d55954","0xb5b717909b9c5ea5"}
db=sqlite3.connect("scan.db",timeout=60)
db.execute("create table if not exists done(h integer primary key,nw int,nd int)")
db.execute("create table if not exists mv(tx text,h int,ts text,frm text,too text,nft int,primary key(tx,nft))")
done={r[0] for r in db.execute("select h from done")}
loc=threading.local(); stat={"429":0,"err":0}
def get(ev,h):
    if not hasattr(loc,"s"): loc.s=requests.Session()
    for i in range(9):
        try:
            r=loc.s.get(B,params={"type":f"A.0b2a3299cc857e29.TopShot.{ev}","start_height":h,"end_height":h+249},timeout=45)
            if r.status_code==200: return r.json()
            stat["429" if r.status_code==429 else "err"]+=1
        except Exception: stat["err"]+=1
        time.sleep(min(30,0.7*2**i))
    raise RuntimeError(f"fail {ev} {h}")
def parse(r):
    for b in r:
        for e in (b.get("events") or []):
            f={x["name"]:x["value"] for x in json.loads(base64.b64decode(e["payload"]))["value"]["fields"]}
            a=(f.get("from") or f.get("to")); a=a["value"]["value"] if a and a.get("value") else None
            yield e["transaction_id"],int(b["block_height"]),b["block_timestamp"],int(f["id"]["value"]),a
def work(h):
    w={};nw=0
    for tx,bh,ts,i,a in parse(get("Withdraw",h)):
        nw+=1
        if a in D: w[(tx,i)]=(bh,ts,a)
    rows=[];nd=0
    if w:
        to={}
        for tx,bh,ts,i,a in parse(get("Deposit",h)):
            nd+=1
            if (tx,i) in w: to[(tx,i)]=a
        rows=[(k[0],v[0],v[1],v[2],to.get(k),k[1]) for k,v in w.items()]
    return h,nw,nd,rows
todo=[h for h in range(S,E,250) if h not in done]
t0=time.time();n=0;fails=0
print("todo",len(todo),flush=True)
with ThreadPoolExecutor(CON) as ex:
    from itertools import islice
    it=iter(todo); import concurrent.futures as cf
    pend={ex.submit(work,h) for h in islice(it,CON*3)}
    while pend:
        dn,pend=cf.wait(pend,return_when=cf.FIRST_COMPLETED)
        for f in dn:
            try:
                h,nw,nd,rows=f.result()
                db.executemany("insert or replace into mv values(?,?,?,?,?,?)",rows); db.execute("insert or replace into done values(?,?,?)",(h,nw,nd)); n+=1
            except Exception as e: fails+=1; print(e,flush=True)
            if n%500==0: db.commit(); print(n,round(time.time()-t0),"s",stat,"fails",fails,flush=True)
        if time.time()-t0<LIM: pend|={ex.submit(work,h) for h in islice(it,len(dn))}
db.commit();print("end",n,round(time.time()-t0),stat,"fails",fails)
