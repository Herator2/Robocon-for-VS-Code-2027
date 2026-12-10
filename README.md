# Robocon for VS Code

> [!WARNING]
> **This project is vibecoded.** Most of it was written with AI assistance and has had limited human review. Use it at your own risk, and expect rough edges.

> [!NOTE]
> This is an unofficial, community-made tool. It is not affiliated with or endorsed by the RoboCon organisers or systemetric.

A VS Code extension for RoboCon Gen 2 BrainBoxes (Shepherd v5). Edit your code in VS Code, push it to the robot, run it and watch the logs. Nothing on the Pi needs to change.

## Install

Download the latest `.vsix` from [Releases](https://github.com/Herator2/Robocon-for-VS-Code-2027/releases), then in VS Code run **Extensions: Install from VSIX...**.

## Develop

```sh
npm install
npm run check   # lint, build, unit and contract tests
```

Tests run against a fake core, so no BrainBox is needed. See [PLAN.md](PLAN.md) for the design.

## License

[MIT](LICENSE)
