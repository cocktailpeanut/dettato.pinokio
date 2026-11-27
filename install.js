const models = ["dettato", "dettato-evidence", "dettato-grouper", "dettato-drums"]

module.exports = {
  requires: { bundle: "ai" },
  run: [
    {
      when: "{{exists('app/env/.dettato-ready')}}",
      method: "fs.rm",
      params: { path: "app/env/.dettato-ready" }
    },
    {
      method: "shell.run",
      params: {
        path: "app",
        venv: "env",
        message: "uv pip install {{platform === 'darwin' ? '' : '--torch-backend auto'}} --upgrade-package dettato -r requirements.txt"
      }
    },
    ...models.map(model => ({
      method: "hf.download",
      params: {
        _: [`kobimusic/${model}`, "config.json", "model.safetensors"],
        "local-dir": `app/models/${model}`
      }
    })),
    {
      method: "shell.run",
      params: {
        path: "app",
        venv: "env",
        env: { DETTATO_WEIGHTS: "models" },
        message: "python -c \"from dettato import Dettato; from pathlib import Path; import flask; Dettato.from_pretrained('cpu'); Path('env/.dettato-ready').touch()\""
      }
    }
  ]
}
