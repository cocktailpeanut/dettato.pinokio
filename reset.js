module.exports = {
  run: ["app/env", "app/models"].map(path => ({
    when: `{{exists('${path}')}}`,
    method: "fs.rm",
    params: { path }
  }))
}
