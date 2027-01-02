import sys,time,json,sqlite3,threading,requests;sys.path.insert(0,"/home/claude/flow")
from cparse import moves
from concurrent.futures import ThreadPoolExecutor,as_completed
M="https://api.mainnet-beta.solana.com";TT="https://solana-mainnet.gateway.tatum.io"
H={"jiY25VMssADHZJep2K2TqiePDNiwKdx7jbnP9YZPhua","6uKecEEDfWyWY6HLkPJ2kpKUgq8HekLRjtuTatoPqCaW","8nD7stModHb7crpUWq3Q1mwDxHmciDa2gbLwKcKp7v7f","Bh43uNnQgFC11gS5bQ6sE8sJVBNBSQi95PjN1U2fUAC3"}
MINT="BhA2Bfd8"
house=lambda w: w in H or w.startswith(MINT)
db=sqlite3.connect("candy.db",timeout=60,check_same_thread=False);lk=threading.Lock()
db.execute("create table if not exists o(id text primary key,path text,done int)")
C={r[0]:json.loads(r[1]) for r in db.execute("select sig,mv from t")}
class Pace:
    def __init__(s,g): s.g=g;s.t=0;s.l=threading.Lock()
    def wait(s):
        with s.l:
            n=time.time();w=max(0,s.t-n);s.t=max(n,s.t)+s.g
        time.sleep(w)
    def slow(s,x):
        with s.l: s.t=max(s.t,time.time()+x)
PC={M:Pace(.27),TT:Pace(.30)};loc=threading.local();turn=[0]
def tx(s):
    with lk:
        if s in C: return C[s]
    if not hasattr(loc,"s"): loc.s=requests.Session()
    for k in range(30):
        turn[0]+=1;U=(M,TT)[turn[0]%2];PC[U].wait()
        try:
            r=loc.s.post(U,json={"jsonrpc":"2.0","id":1,"method":"getTransaction","params":[s,{"encoding":"jsonParsed","maxSupportedTransactionVersion":0}]},timeout=40)
            if r.status_code==200 and r.json().get("result"):
                m=moves(r.json()["result"])
                with lk: C[s]=m;db.execute("insert or ignore into t values(?,?)",(s,json.dumps(m)))
                return m
            if r.status_code==429: PC[U].slow(1.5)
        except Exception: time.sleep(1)
    raise RuntimeError(s)
def asset(i,S):
    held=None;path=[]
    for s,bt in S:
        for m in tx(s):
            if m[1]==i:
                path.append((s,bt,m[0],m[2]))
                if m[0]=="T" and house(m[2]) and held: return i,path,1
                held=None if house(m[2]) else m[2]
    return i,path,0
A=db.execute("select id,owner,col from a where col<>'postseason'").fetchall();dn={r[0] for r in db.execute("select id from o")}
todo=[r for r in A if r[1] in H and r[0] not in dn]
# the oldest signature is the mint: skip it, Candy's minter holds every pack at birth
SG={r[0]:db.execute("select sig,bt from s where id=? order by bt,rowid desc",(r[0],)).fetchall()[1:] for r in todo}
print("packs back with Candy",len(todo),flush=True);t0=time.time();n=0
with ThreadPoolExecutor(14) as ex:
    for f in as_completed([ex.submit(asset,r[0],SG[r[0]]) for r in todo]):
        try: i,p,d=f.result()
        except Exception as e: print("fail",e,flush=True);continue
        with lk: db.execute("insert or replace into o values(?,?,?)",(i,json.dumps(p),d));n+=1
        if n%100==0:
            with lk: db.commit()
            print(n,len(todo),"tx",len(C),round(time.time()-t0),flush=True)
with lk: db.commit()
print("END",n,flush=True)
