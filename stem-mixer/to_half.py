import onnx, numpy as np
from onnx import numpy_helper, helper, TensorProto
m=onnx.load("core.onnx"); g=m.graph
new_init=[]; casts=[]
for i in g.initializer:
    a=numpy_helper.to_array(i)
    if a.dtype==np.float32 and a.size>=16:
        h=numpy_helper.from_array(a.astype(np.float16), i.name+"__h"); new_init.append(h)
        casts.append(helper.make_node("Cast",[i.name+"__h"],[i.name],to=TensorProto.FLOAT))
    else: new_init.append(i)
del g.initializer[:]; g.initializer.extend(new_init)
nodes=list(g.node); del g.node[:]; g.node.extend(casts+nodes)
onnx.save(m,"core16.onnx")
