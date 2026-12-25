# eaukcionai archyvas

**<https://eaukcionai.github.io/>**

*Tie patys aukcionai kaip eaukcionai.lt, tik patogiau naršyti. Duomenys atnaujinami kartą per dieną.*

This is a more user-friendly copy of [eaukcionai.lt](https://www.eaukcionai.lt), the Lithuanian site for bailiff, municipal and other public auctions. It has the same auctions, updated once a day. The page is in Lithuanian.

It is an independent project and is not run by eaukcionai.lt. Every row links to the original auction page. Check the details there before you bid.

## What it adds

- Search by name or address, and filters that accept several municipalities, places and property types at once.
- Ended auctions stay in the list. The archive goes back to 2020.
- Statistics on prices and results for the auctions you filtered.
- Marks for the objects you want to follow. Marks and filters are saved in your browser only.
- An estimate of how likely a live auction is to get a bid.

## What it leaves out

Owner names, contact persons and free-text descriptions are never stored. You can find them on the original page.

## How it works

A GitHub Actions job reads eaukcionai.lt every night, at most one request per second, and commits the result to `data/`. A second job turns the data into SQLite files and publishes them with the page. The browser searches those files itself, so there is no server.

[PLAN.md](PLAN.md) describes the data, the rules and the reasons behind them.

## Run it on your computer

You need [uv](https://docs.astral.sh/uv/).

```sh
git clone https://github.com/eaukcionai/eaukcionai.github.io.git
cd eaukcionai.github.io
uv run --locked python -m eaukcionai.build_site
python3 -m http.server 8000 -d site
```

Then open <http://localhost:8000>.

## Contributing

Contributions are welcome. To report a bug or suggest an idea, [open an issue](https://github.com/eaukcionai/eaukcionai.github.io/issues), in Lithuanian or English. To change something, open a pull request. For a larger change, open an issue first so we can agree on the approach.

Run the tests before you open a pull request. The second command needs [Node.js](https://nodejs.org/).

```sh
uv run --locked pytest
node --test site/*.test.js tests/*.mjs
```

Two rules protect other people. Never store personal data, and never send eaukcionai.lt more than one request per second.
