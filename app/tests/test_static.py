import importlib
import mimetypes
import unittest

import server


class StaticScriptTypeTest(unittest.TestCase):
    def tearDown(self):
        mimetypes.add_type("text/javascript", ".js")
        importlib.reload(server)

    def test_serves_scripts_as_javascript_despite_a_text_plain_registry_entry(self):
        # Simulate a Windows registry that maps .js to text/plain, which mimetypes
        # loads at startup and which would stop browsers from running module scripts.
        mimetypes.add_type("text/plain", ".js")
        importlib.reload(server)
        client = server.app.test_client()
        for script in ["app.js", "export-menu.js", "render-worker.js", "midi-worklet.js"]:
            with self.subTest(script=script):
                response = client.get("/static/" + script)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.mimetype, "text/javascript")
                response.close()


if __name__ == "__main__":
    unittest.main()
