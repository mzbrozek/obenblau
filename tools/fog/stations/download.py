"""Cache public MeteoSwiss hourly station files, with no credentials."""

from pathlib import Path
import subprocess
import time


HERE = Path(__file__).resolve().parent
CACHE = HERE / 'cache'
COLLECTION = 'https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn'
GROUPS = {
    'west': ('NEU', 'CRM', 'COY', 'CHM', 'CHA'),
    'central': ('KLO', 'PFA', 'SMA', 'LAE', 'UEB'),
    'east': ('BIZ', 'ARH', 'STG', 'HOE', 'SAE'),
    'alpine': ('CHU', 'RAG', 'SRS', 'VAB', 'CMA'),
    'south': ('MAG', 'OTL', 'COM', 'CIM'),
}


def download(url, name):
    path = CACHE / (name + '.csv')
    headers = CACHE / (name + '.headers')
    if path.is_file() and headers.is_file():
        if headers.read_text(encoding='latin-1').splitlines()[0].split()[1] == '200':
            return
        raise ValueError(f'Cached HTTP failure for {url}. See {headers}')
    pending = path.with_suffix('.pending')
    result = subprocess.run(
        ['curl', '--silent', '--show-error', '--max-time', '90', '--user-agent', 'DataClient/1.0',
         '--dump-header', str(headers), '--output', str(pending), '--write-out', '%{http_code}', url],
        text=True,
        capture_output=True,
        check=False,
    )
    if result.returncode:
        raise OSError(f'Failed to download {url}. See {headers}. {result.stderr.strip()}')
    pending.rename(path)
    print(f'{result.stdout} {path.name} {path.stat().st_size:,} bytes', flush=True)
    time.sleep(1)
    if result.stdout != '200':
        raise ValueError(f'HTTP {result.stdout} for {url}. See {headers}')


def main():
    CACHE.mkdir(exist_ok=True)
    for name in ('stations', 'parameters'):
        download(f'{COLLECTION}/ogd-smn_meta_{name}.csv', name)
    for station in dict.fromkeys(station for stations in GROUPS.values() for station in stations):
        slug = station.lower()
        download(f'{COLLECTION}/{slug}/ogd-smn_{slug}_h_historical_2020-2029.csv', f'{slug}-historical')
        download(f'{COLLECTION}/{slug}/ogd-smn_{slug}_h_recent.csv', f'{slug}-recent')


if __name__ == '__main__':
    main()
