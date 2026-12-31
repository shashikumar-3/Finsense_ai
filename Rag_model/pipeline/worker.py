"""Bounded JSON-lines worker. One request at a time keeps CLI state isolated."""
import contextlib
import io
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from Rag_model.pipeline import rag_service, telemetry

def serve():
    output = sys.stdout
    def write(value):
        output.write(json.dumps(value, ensure_ascii=False, allow_nan=False) + '\n')
        output.flush()
    for line in sys.stdin:
        request = {}
        start = time.perf_counter()
        try:
            request = json.loads(line)
            request_id = request['id']
            telemetry.timings.set({})
            telemetry.sink.set(lambda event: write({'id': request_id, 'event': event}) if request.get('stream') else None)
            buffer = io.StringIO()
            with contextlib.redirect_stdout(buffer):
                rag_service.main(request['args'])
            # CLI diagnostics may precede the single JSON result.
            result = json.loads(buffer.getvalue().strip().splitlines()[-1])
            write({'id': request_id, 'result': result, 'timings': telemetry.timings.get(), 'worker_ms': round((time.perf_counter() - start) * 1000, 2)})
        except Exception as error:
            write({'id': request.get('id'), 'error': type(error).__name__})
        finally:
            telemetry.sink.set(None)
            telemetry.timings.set(None)

if __name__ == '__main__':
    serve()
