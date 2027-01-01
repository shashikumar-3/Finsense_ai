import subprocess
import sys
import unittest

class LazyStartupTests(unittest.TestCase):
    def test_worker_import_defers_provider_and_vector_dependencies(self):
        code = "import sys; import Rag_model.pipeline.worker; assert 'pandas' not in sys.modules; assert 'chromadb' not in sys.modules; assert 'Rag_model.llm.finrobot_agent' not in sys.modules"
        result = subprocess.run([sys.executable, '-c', code], capture_output=True, text=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)
