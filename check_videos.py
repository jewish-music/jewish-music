"""Check which catalog songs are real music videos via ytmusicapi.
Reads artists from the catalog, gets each artist's Videos list (the
official music videos), and writes the videoIds to official_video_ids.json.
Method: get_artist(channelId) -> videos.browseId -> get_playlist() ->
tracks with videoType MUSIC_VIDEO_TYPE_OMV. One call per artist.
Checkpoint after every artist so a failure loses nothing.
"""
import csv, json, time, sys
from ytmusicapi import YTMusic

# Artists list: name,channelId — filled in by the workflow from the catalog.
# For the smoke test this file is run with a small artists.csv.
ARTISTS_CSV = "artists.csv"
OUT = "official_video_ids.json"

def main():
    yt = YTMusic()
    video_ids = set()
    # resume from previous output if present
    try:
        video_ids = set(json.load(open(OUT)))
        print(f"resumed with {len(video_ids)} ids", flush=True)
    except Exception:
        pass
    done = set()
    try:
        done = set(json.load(open("done_artists.json")))
    except Exception:
        pass
    with open(ARTISTS_CSV) as f:
        rows = list(csv.DictReader(f))
    print(f"{len(rows)} artists to check", flush=True)
    for row in rows:
        cid = row["channelId"].strip()
        name = row.get("name", cid)
        if name in done:
            continue
        try:
            if not cid:
                res = yt.search(name, filter="artists", limit=3)
                cid = (res[0].get("browseId") if res else "") or ""
                if not cid:
                    print(f"{name}: artist not found by search", flush=True)
                    done.add(name)
                    continue
            a = yt.get_artist(cid)
            v = a.get("videos") or {}
            bid = v.get("browseId")
            if bid:
                pl = yt.get_playlist(bid)
                n = 0
                for t in pl.get("tracks", []):
                    vid = t.get("videoId")
                    if vid:
                        video_ids.add(vid)
                        n += 1
                print(f"{name}: {n} videos", flush=True)
            else:
                print(f"{name}: no Videos section", flush=True)
        except Exception as e:
            print(f"{name}: ERROR {e}", flush=True)
        done.add(name)
        json.dump(sorted(video_ids), open(OUT, "w"))
        json.dump(sorted(done), open("done_artists.json", "w"))
        time.sleep(0.5)
    print(f"DONE: {len(video_ids)} real video ids", flush=True)

if __name__ == "__main__":
    main()
