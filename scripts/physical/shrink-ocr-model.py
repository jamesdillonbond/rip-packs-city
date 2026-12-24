"""Shrink an ONNX model's stored weights to 8 bits (per channel) and turn them back to floats on load. The maths stays float.

Made assets/ocr/*.onnx on 2026-12-24 (see assets/ocr/README.md). Only needed again to change the reader:
    pip install onnx numpy rapidocr-onnxruntime==1.2.3
    python3 scripts/physical/shrink-ocr-model.py ch_PP-OCRv3_rec_infer.onnx assets/ocr/text-read.onnx 8
ONNX's own dynamic quantization was tried first and broke this model (0 of 94 cards read).
"""
import onnx,sys,numpy as np
from onnx import helper,numpy_helper,TensorProto
def pack(src,dst,bits):
    m=onnx.load(src); g=m.graph; nodes=[]; n8=0
    cons={}
    for n in g.node:
        for k,i in enumerate(n.input): cons.setdefault(i,[]).append((n.op_type,k))
    def emit(name,a):
        nonlocal n8
        use=cons.get(name,[])
        if bits==8 and a.ndim>=2 and a.size>=1024 and use and all(o in('Conv','MatMul','Gemm') and k==1 for o,k in use):
            ax=0 if use[0][0]=='Conv' else a.ndim-1
            red=tuple(i for i in range(a.ndim) if i!=ax); s=np.abs(a).max(axis=red)/127; s[s==0]=1
            sh=[1]*a.ndim; sh[ax]=-1; q=np.clip(np.round(a/s.reshape(sh)),-127,127).astype(np.int8); n8+=1
            g.initializer.extend([numpy_helper.from_array(q,name+'_q'),numpy_helper.from_array(s.reshape(sh).astype(np.float32),name+'_s')])
            nodes.extend([helper.make_node('Cast',[name+'_q'],[name+'_f'],to=TensorProto.FLOAT,name=name+'_c'),helper.make_node('Mul',[name+'_f',name+'_s'],[name],name=name+'_m')])
        else:
            g.initializer.append(numpy_helper.from_array(a.astype(np.float16),name+'_h')); nodes.append(helper.make_node('Cast',[name+'_h'],[name],to=TensorProto.FLOAT,name=name+'_c'))
    keep=[]
    for i in list(g.initializer):
        a=numpy_helper.to_array(i)
        if a.dtype==np.float32 and a.size>=256: g.initializer.remove(i); emit(i.name,a)
    for n in g.node:
        if n.op_type=='Constant' and n.attribute[0].name=='value':
            a=numpy_helper.to_array(n.attribute[0].t)
            if a.dtype==np.float32 and a.size>=256: emit(n.output[0],a); continue
        keep.append(n)
    del g.node[:]; g.node.extend(nodes+keep)
    onnx.save(m,dst); print(dst,n8,'8-bit weights')
if __name__=='__main__': pack(sys.argv[1],sys.argv[2],int(sys.argv[3]))
