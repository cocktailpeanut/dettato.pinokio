module.exports = {
  run: [{
    method: "shell.run",
    params: {
      shell: "bash",
      message: "if git rev-parse --verify --quiet '@{upstream}' >/dev/null 2>&1; then git pull --ff-only; else echo 'No tracked launcher branch. Updating Dettato and its models.'; fi"
    }
  }, {
    method: "script.start",
    params: { uri: "install.js" }
  }]
}
