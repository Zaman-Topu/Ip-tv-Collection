import asyncio
import aiohttp
import re
from datetime import datetime, timezone, timedelta
import socket
from urllib.parse import urljoin, urlparse
import sys

# Windows select() loop is limited to 64 file descriptors; limit semaphore concurrency on Windows to 45
SEMAPHORE_LIMIT = 45 if sys.platform == 'win32' else 150

M3U_FILE = "FINAL_IPTV_COMPLETE.m3u"
ACTIVE_M3U_FILE = "FINAL_IPTV_ACTIVE.m3u"
GEO_M3U_FILE = "FINAL_IPTV_GEO.m3u"
DEAD_M3U_FILE = "FINAL_IPTV_DEAD.m3u"
README_FILE = "README.md"
CUSTOM_FILE = "custom_playlist.m3u"

PLUTO_LIVE_REGIONS = [
    "AR", "AT", "AU", "BO", "BR", "CA", "CH", "CL", "CO", "CR", "DE", "DK",
    "DO", "EC", "ES", "FR", "GB", "GT", "HN", "IT", "MX", "NI", "NO", "PA",
    "PE", "PY", "SE", "SV", "US", "UY", "VE"
]

SOURCE_URLS = [
    "https://iptv-org.github.io/iptv/languages/ben.m3u",
    "https://iptv-org.github.io/iptv/languages/eng.m3u",
    "https://iptv-org.github.io/iptv/index.m3u",
    "https://iptv-org.github.io/iptv/categories/sports.m3u",
    "https://iptv-org.github.io/iptv/categories/movies.m3u",
    "https://iptv-org.github.io/iptv/categories/news.m3u",
    "https://iptv-org.github.io/iptv/categories/music.m3u",
    "https://iptv-org.github.io/iptv/categories/kids.m3u",
    "https://iptv-org.github.io/iptv/categories/entertainment.m3u",
    "https://iptv-org.github.io/iptv/categories/documentary.m3u",
    "https://iptv-org.github.io/iptv/countries/bd.m3u",
    "https://iptv-org.github.io/iptv/countries/in.m3u",
    "https://iptv-org.github.io/iptv/countries/us.m3u",
    "https://iptv-org.github.io/iptv/countries/uk.m3u",
    "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8",
    "https://raw.githubusercontent.com/abusaeeidx/Mrgify-BDIX-IPTV/main/playlist.m3u",
    "https://iptv-org.github.io/iptv/regions/amer.m3u",
    "https://iptv-org.github.io/iptv/regions/eur.m3u",
    "https://iptv-org.github.io/iptv/regions/asia.m3u",
    "https://iptv-org.github.io/iptv/regions/afr.m3u",
    "https://iptv-org.github.io/iptv/regions/oce.m3u",
    "https://iptv-org.github.io/iptv/countries/us.m3u",
    "https://iptv-org.github.io/iptv/countries/de.m3u",
    "https://iptv-org.github.io/iptv/countries/fr.m3u",
    "https://iptv-org.github.io/iptv/countries/ca.m3u",
    "https://iptv-org.github.io/iptv/countries/es.m3u",
    "https://iptv-org.github.io/iptv/countries/it.m3u",
    "https://iptv-org.github.io/iptv/countries/br.m3u",
    "https://raw.githubusercontent.com/Monjil404/livetv/refs/heads/main/pro",
    "https://raw.githubusercontent.com/Monjil404/TVspo/refs/heads/main/tvs",
    "https://raw.githubusercontent.com/ashik4u/mrgify-clean/main/playlist.m3u",
    "https://raw.githubusercontent.com/imShakil/tvlink/refs/heads/main/iptv.m3u8",
    "https://raw.githubusercontent.com/tvbd/m3uplayer/refs/heads/main/m3u/xniptv.m3u",
    "https://raw.githubusercontent.com/time2shine/IPTV/master/combined.m3u",
    "https://raw.githubusercontent.com/ShamimHossainOfficial/IPTV/master/BDIX-IPTV.m3u8",
    "https://raw.githubusercontent.com/Shadmanislam/bdiptv/master/BD%20IPTV.m3u",
    "https://raw.githubusercontent.com/DrSujonPaul/Sujon/6dc6a1d4eaa20a9239ae27d8e0f00182b60eeb47/iptv",
    "https://raw.githubusercontent.com/srhady/Hady/refs/heads/main/akash_live.m3u",
    "https://raw.githubusercontent.com/bugsfreeweb/LiveTVCollector/main/LiveTV/Bangladesh/LiveTV.m3u",
    "https://raw.githubusercontent.com/bugsfreeweb/LiveTVCollector/main/LiveTV/India/LiveTV.m3u",
    "https://lupael.github.io/IPTV/running.m3u",
    "https://raw.githubusercontent.com/srhady/axsports/refs/heads/main/playlist.m3u"
] + [
    f"https://raw.githubusercontent.com/OwnerPlugins/pluto-tv-m3u/main/pluto-live-{region}.m3u"
    for region in PLUTO_LIVE_REGIONS
]

# ─── ISP / BDIX Detection ────────────────────────────────────────────────────
# Bangladeshi ISP hostnames and BDIX-related keywords
BDIX_KEYWORDS = [
    # Core BDIX / FTP markers
    'bdix', 'ftp.', 'ftpbd', 'bdftp',
    # Major BD ISPs
    'link3', 'link3tech', 'amberit', 'carnival', 'samonline', 'dotinternet',
    'ksnetwork', 'dfn', 'optimax', 'circleftp', 'agni', 'amber', 'accesstel',
    'bracnet', 'brainstation23', 'bttb', 'btcl', 'metronet', 'mango', 'novocom',
    'northsouth', 'online.com.bd', 'palmnet', 'primonet', 'ranks', 'revivenet',
    'skynet', 'ssl.com.bd', 'ultranet', 'windstream', 'wifibd', 'x-net',
    'zerionbd', 'aamra', 'brac', 'gpcdn', 'ncare.live', 'aynaott',
    'toffeelive', 'bioscopelive', 'sonarbanglatv', 'jagobd', 'akashlive',
    'matribhumitv', 'thelegitpro', 'bozztv',
    # Common BD local domains
    '.com.bd', '.net.bd', '.org.bd', '.edu.bd', '.gov.bd',
]

# Private / CGNAT IP ranges that indicate local/ISP-only streams
_PRIVATE_IP_RE = re.compile(
    r'^('
    r'10\.'                              # Class A private
    r'|192\.168\.'                       # Class C private
    r'|172\.(1[6-9]|2[0-9]|3[0-1])\.'  # Class B private
    r'|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.'  # CGNAT (RFC 6598)
    r'|127\.'                            # Loopback
    r'|169\.254\.'                       # Link-local
    r')'
)

# Ports commonly used by BD local streaming servers
_LOCAL_PORTS = {554, 1935, 8080, 8081, 8082, 8088, 8090, 8888, 9000, 9001, 9002,
                1234, 4444, 6969, 7070, 7777, 8008, 8085, 8086, 8443, 9090}

def is_local_isp_stream(url):
    try:
        parsed = urlparse(url)
        host = parsed.hostname or ''
        port = parsed.port

        # 1. Private / CGNAT IP address
        if _PRIVATE_IP_RE.match(host):
            return True

        host_lower = host.lower()
        full_url_lower = url.lower()

        # 2. Hostname or URL contains a known ISP/BDIX keyword
        if any(kw in host_lower or kw in full_url_lower for kw in BDIX_KEYWORDS):
            return True

        # 3. Public IP with a typical local-streaming port (strong signal of ISP-only)
        if port in _LOCAL_PORTS and re.match(r'^\d+\.\d+\.\d+\.\d+$', host):
            return True

    except Exception:
        pass
    return False

async def check_url(session, url):
    if is_local_isp_stream(url):
        return 'isp_bdix'

    headers = {
        'Range': 'bytes=0-4095',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    }

    async def fetch_sample(target):
        async with session.get(target, headers=headers, timeout=8, allow_redirects=True) as resp:
            sample = await resp.content.read(4096)
            return resp.status, str(resp.url), resp.headers.get('Content-Type', '').lower(), sample

    def failed_status(status, content_type, sample):
        if status in (401, 403, 451):
            return 'blocked'
        if status not in (200, 206) or len(sample) < 16:
            return 'down'
        if 'text/html' in content_type or sample.lstrip().lower().startswith((b'<!doctype html', b'<html')):
            return 'blocked'
        return None

    def is_hls_manifest(sample):
        return sample.decode('utf-8-sig', errors='replace').lstrip().startswith('#EXTM3U')

    try:
        status, final_url, content_type, sample = await fetch_sample(url)
        failure = failed_status(status, content_type, sample)
        if failure:
            return failure

        for _ in range(2):
            if not is_hls_manifest(sample):
                if content_type.startswith('text/') and 'mpegurl' not in content_type:
                    return 'down'
                return 'active'

            resource = next_hls_resource(sample.decode('utf-8-sig', errors='replace'))
            if not resource:
                return 'down'

            resource_type, resource_url = resource
            status, next_url, content_type, sample = await fetch_sample(urljoin(final_url, resource_url))
            failure = failed_status(status, content_type, sample)
            if failure:
                return failure
            final_url = next_url

            if resource_type == 'playlist' and not is_hls_manifest(sample):
                return 'down'
            if resource_type == 'segment':
                if is_hls_manifest(sample):
                    continue
                if content_type.startswith('text/') and 'mpegurl' not in content_type:
                    return 'down'
                return 'active'

        return 'down'
    except Exception:
        return 'down'

def next_hls_uri(lines, start):
    for line in lines[start:]:
        line = line.strip()
        if line and not line.startswith('#'):
            return line
    return None

def next_hls_resource(manifest):
    lines = manifest.splitlines()

    for index, line in enumerate(lines):
        if line.strip().startswith('#EXT-X-STREAM-INF:'):
            uri = next_hls_uri(lines, index + 1)
            return ('playlist', uri) if uri else None

    for index, line in enumerate(lines):
        marker = line.strip()
        if marker.startswith('#EXTINF:'):
            uri = next_hls_uri(lines, index + 1)
            return ('segment', uri) if uri else None
        if marker.startswith('#EXT-X-PART:'):
            match = re.search(r'\bURI="([^"]+)"', marker)
            if match:
                return 'segment', match.group(1)

    return None

async def fetch_playlist(session, url):
    try:
        async with session.get(url, timeout=15) as resp:
            if resp.status == 200:
                text = await resp.text()
                return text
    except Exception as e:
        print(f"Failed to fetch {url}: {e}")
    return ""

async def main():
    channel_entries = []
    seen_urls = set()

    connector = aiohttp.TCPConnector(limit=SEMAPHORE_LIMIT, ssl=False)
    async with aiohttp.ClientSession(connector=connector) as session:
        print("Fetching latest playlists from sources...")
        tasks = [fetch_playlist(session, url) for url in SOURCE_URLS]
        results = await asyncio.gather(*tasks)

        print("Loading custom playlist to prioritize working links...")
        custom_names = set()
        import os
        if os.path.exists(CUSTOM_FILE):
            with open(CUSTOM_FILE, 'r', encoding='utf-8') as f:
                lines = f.readlines()
                c_extinf = None
                for line in lines:
                    line = line.strip()
                    if not line: continue
                    if line.startswith('#EXTINF'):
                        c_extinf = line
                    elif not line.startswith('#'):
                        if line not in seen_urls:
                            seen_urls.add(line)
                            channel_entries.append({'extinf': c_extinf, 'url': line})
                            # Extract base name to protect it
                            import re
                            name_match = re.search(r',([^,]+)$', c_extinf) if c_extinf else None
                            if name_match:
                                base_name = re.sub(r'\(.*?\)', '', name_match.group(1)).strip().lower()
                                custom_names.add(base_name)
                        c_extinf = None
        print(f"Loaded {len(custom_names)} custom channels to protect from overwriting.")

        print("Merging and deduplicating scraped playlists...")
        for text in results:
            if not text: continue
            current_extinf = None
            for line in text.splitlines():
                line = line.strip()
                if not line:
                    continue
                if line.startswith('#EXTINF'):
                    current_extinf = line
                elif not line.startswith('#'):
                    if line not in seen_urls:
                        # Only add if we don't already have a custom working version of this channel
                        import re
                        name_match = re.search(r',([^,]+)$', current_extinf) if current_extinf else None
                        base_name = ""
                        if name_match:
                            base_name = re.sub(r'\(.*?\)', '', name_match.group(1)).strip().lower()
                        
                        if base_name not in custom_names:
                            seen_urls.add(line)
                            channel_entries.append({'extinf': current_extinf, 'url': line})
                    current_extinf = None

        print(f"Deduplicated total: {len(channel_entries)} unique channels.")

        total = len(channel_entries)
        stats = {'active': 0, 'blocked': 0, 'isp_bdix': 0, 'down': 0}
        url_status = {}

        print(f"Starting check for {total} channels...")
        sem = asyncio.Semaphore(SEMAPHORE_LIMIT)
        
        async def bound_check(url):
            async with sem:
                status = await check_url(session, url)
                stats[status] += 1
                url_status[url] = status
                completed = sum(stats.values())
                if completed % 1000 == 0 or completed == total:
                    print(f"Progress: {completed}/{total} (Active: {stats['active']}, Blocked: {stats['blocked']}, BDIX: {stats['isp_bdix']}, Down: {stats['down']})")

        tasks = [bound_check(entry['url']) for entry in channel_entries]
        await asyncio.gather(*tasks)

    # Filter channels and rewrite M3U files
    active_lines = ['#EXTM3U']
    geo_lines = ['#EXTM3U']
    dead_lines = ['#EXTM3U']
    complete_lines = ['#EXTM3U']
    
    for entry in channel_entries:
        url = entry['url']
        extinf = entry['extinf']
        status = url_status.get(url, 'down')
        
        # Build string blocks for the channel
        block = f"{extinf}\n{url}" if extinf else url
        
        if status in ['active', 'isp_bdix']:
            active_lines.append(block)
        elif status == 'blocked':
            geo_lines.append(block)
        elif status == 'down':
            dead_lines.append(block)
            
        complete_lines.append(block)
            
    # Overwrite the files
    with open(ACTIVE_M3U_FILE, 'w', encoding='utf-8') as f:
        f.write('\n'.join(active_lines) + '\n')
    with open(GEO_M3U_FILE, 'w', encoding='utf-8') as f:
        f.write('\n'.join(geo_lines) + '\n')
    with open(DEAD_M3U_FILE, 'w', encoding='utf-8') as f:
        f.write('\n'.join(dead_lines) + '\n')
    with open(M3U_FILE, 'w', encoding='utf-8') as f:
        f.write('\n'.join(complete_lines) + '\n')

    # Save to JSON for Web Player
    import json
    with open('channel_status.json', 'w', encoding='utf-8') as f:
        json.dump(url_status, f)

    active = stats['active']
    blocked = stats['blocked']
    isp_bdix = stats['isp_bdix']
    down = stats['down']

    p_active = (active / total * 100) if total > 0 else 0
    p_blocked = (blocked / total * 100) if total > 0 else 0
    p_isp = (isp_bdix / total * 100) if total > 0 else 0
    p_down = (down / total * 100) if total > 0 else 0

    bst_time = datetime.now(timezone(timedelta(hours=6))).strftime("%Y-%m-%d %I:%M %p (BST)")

    stats_md = f"""
> **Last Checked:** {bst_time}
> *Next automated live scan runs every 2 days via GitHub Actions.*

| Status | Count | Percentage | Description |
| :--- | :---: | :---: | :--- |
| 🟢 **Active** | **{active}** | {p_active:.1f}% | Online and streaming globally. |
| 🔵 **Local ISP / BDIX** | **{isp_bdix}** | {p_isp:.1f}% | Classified by local ISP/BDIX host; not verified from this runner. |
| 🟡 **Geo-Blocked** | **{blocked}** | {p_blocked:.1f}% | Stream is online but restricted to specific countries. |
| 🔴 **Down / Error** | **{down}** | {p_down:.1f}% | Server offline, timed out, or returning errors globally. |
| 📺 **Total Tested** | **{total}** | 100% | Total channels in the playlist. |

<details>
<summary><b>Show Visual Chart 📊</b></summary>

```mermaid
pie title IPTV Channel Status Breakdown
    "Active (🟢)" : {active}
    "Local ISP/BDIX (🔵)" : {isp_bdix}
    "Geo-Blocked (🟡)" : {blocked}
    "Down (🔴)" : {down}
```
</details>
"""

    print("Updating README.md...")
    with open(README_FILE, 'r', encoding='utf-8') as f:
        content = f.read()

    new_content = re.sub(
        r'<!-- STATS:START -->.*<!-- STATS:END -->',
        f'<!-- STATS:START -->\n{stats_md.strip()}\n<!-- STATS:END -->',
        content,
        flags=re.DOTALL
    )

    with open(README_FILE, 'w', encoding='utf-8') as f:
        f.write(new_content)
    print("Done!")

if __name__ == "__main__":
    import sys
    asyncio.run(main())
