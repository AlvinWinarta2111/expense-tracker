# Makes rec.onnx and chars.txt from the original PP-OCRv6 reader: keeps only the characters found on Indonesian and
# English bills. That makes it 9 MB smaller, and it can't mistake a smudge for a Chinese character any more.
#
#   pip download rapidocr==3.10.1 --no-deps && unzip rapidocr-*.whl
#   pip install onnx && python models/slim.py rapidocr/models/PP-OCRv6_rec_small.onnx
#
# To read other scripts (say Japanese), add their characters to KEEP.
import sys
from pathlib import Path

import onnx
from onnx import numpy_helper

KEEP = "".join(chr(c) for c in range(33, 127)) + "×–—•·’‘“”…°½¼¾¥€£éèêëáàâäãåçíìîïñóòôöõúùûüÉ"
here = Path(__file__).parent

model = onnx.load(sys.argv[1])
known = next(p.value for p in model.metadata_props if p.key == "character").split("\n")
classes = [""] + known + [" "]  # 0 = nothing there, last = space
picked = [0] + [classes.index(c) for c in KEEP if c in classes] + [len(classes) - 1]

for weight in model.graph.initializer:
    if weight.name in ("linear_8.w_0", "linear_8.b_0"):  # the last layer: one column per character
        weight.CopyFrom(numpy_helper.from_array(numpy_helper.to_array(weight)[..., picked].copy(), weight.name))
del model.metadata_props[:]
del model.graph.value_info[:]  # old shapes; worked out again on loading
size = model.graph.output[0].type.tensor_type.shape.dim[2]
size.ClearField("dim_param")
size.dim_value = len(picked)

onnx.checker.check_model(model)
onnx.save(model, here / "rec.onnx")
(here / "chars.txt").write_text("".join(classes[i] for i in picked[1:]), encoding="utf-8")
print(f"{len(picked)} characters")
