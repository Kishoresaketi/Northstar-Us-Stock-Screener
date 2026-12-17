#!/usr/bin/env python3
"""Regression tests for the Wikipedia business-description build
(Phase 3, batch 3b).

Run:  python3 tests/test_descriptions.py
  or:  python3 -m unittest discover -s tests -v

No network access: matching and the build run against stubbed
search/fetch functions and a temporary financials dir.
"""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import scripts.build_descriptions as desc

FAKE_SUMMARIES = {
    "Apple Inc.": {
        "type": "standard", "title": "Apple Inc.",
        "description": "American multinational technology company",
        "extract": ("Apple Inc. is an American multinational technology company "
                    "headquartered in Cupertino, California."),
        "content_urls": {"desktop": {"page": "https://en.wikipedia.org/wiki/Apple_Inc."}},
    },
    "Nvidia": {
        "type": "standard", "title": "Nvidia",
        "description": "American multinational technology company",
        "extract": ("Nvidia Corporation is an American multinational technology "
                    "company headquartered in Santa Clara, California."),
        "content_urls": {"desktop": {"page": "https://en.wikipedia.org/wiki/Nvidia"}},
    },
    "General Electric Company": {
        "type": "standard", "title": "General Electric Company",
        "description": "British industrial conglomerate",
        "extract": ("The General Electric Company (GEC) was a major British "
                    "industrial conglomerate involved in consumer and defence "
                    "electronics."),
        "content_urls": {"desktop": {"page": "https://en.wikipedia.org/wiki/General_Electric_Company"}},
    },
    "GE Aerospace": {
        "type": "standard", "title": "GE Aerospace",
        "description": "American aircraft engine manufacturer",
        "extract": ("General Electric Company is an American aircraft engine "
                    "supplier headquartered in Evendale, Ohio."),
        "content_urls": {"desktop": {"page": "https://en.wikipedia.org/wiki/GE_Aerospace"}},
    },
    "Apple": {
        "type": "standard", "title": "Apple",
        "description": "Fruit of the apple tree",
        "extract": "An apple is the round, edible fruit of an apple tree.",
        "content_urls": {"desktop": {"page": "https://en.wikipedia.org/wiki/Apple"}},
    },
}


def stub_search_factory(mapping):
    def search(url):
        from urllib.parse import unquote, urlparse, parse_qs
        q = parse_qs(urlparse(url).query).get("srsearch", [""])[0]
        name = unquote(q)
        return 200, {"query": {"search": [{"title": t} for t in mapping.get(name, [])]}}
    return search


def stub_fetch_factory(summaries):
    def fetch(url):
        from urllib.parse import unquote
        title = unquote(url.rsplit("/", 1)[-1]).replace("_", " ")
        data = summaries.get(title)
        if data is None:
            return 404, {}
        return 200, data
    return fetch


class TestNormalizeAndMatch(unittest.TestCase):
    def test_suffixes_stripped(self):
        self.assertEqual(desc.normalize_title("AMAZON COM INC"), "amazon com")
        self.assertEqual(desc.normalize_title("Berkshire Hathaway Inc."), "berkshire hathaway")
        self.assertEqual(desc.normalize_title("COSTCO WHOLESALE CORP /NEW"), "costco wholesale")
        # Mid-name abbreviations canonicalise to the full word.
        self.assertEqual(desc.normalize_title("PACKAGING CORP OF AMERICA"),
                         "packaging corporation of america")
        # "U.S." reduces to "us" (periods are not spaced here, so the
        # initials do not split into single letters).
        self.assertEqual(desc.normalize_title("U.S. Bancorp"), "us bancorp")

    def test_clean_name_drops_slash_suffix(self):
        self.assertEqual(desc.clean_name("COSTCO WHOLESALE CORP /NEW"), "COSTCO WHOLESALE CORP")
        self.assertEqual(desc.clean_name("Apple Inc."), "Apple Inc.")
        self.assertEqual(desc.clean_name("US BANCORP \\DE\\"), "US BANCORP")

    def test_titles_match(self):
        self.assertTrue(desc.titles_match("NVIDIA CORP", "Nvidia"))
        self.assertTrue(desc.titles_match("AMAZON COM INC", "Amazon"))
        self.assertTrue(desc.titles_match("Apple Inc.", "Apple Inc."))
        self.assertTrue(desc.titles_match("Meta Platforms, Inc.", "Meta Platforms"))
        self.assertTrue(desc.titles_match("GENERAL ELECTRIC CO", "General Electric Company"))
        # Apostrophes and accents reduce to the same form.
        self.assertTrue(desc.titles_match("MCDONALDS CORP", "McDonald's"))
        self.assertTrue(desc.titles_match("LOWES COMPANIES INC", "Lowe's"))
        self.assertTrue(desc.titles_match("DOMINOS PIZZA INC", "Domino's Pizza"))
        self.assertTrue(desc.titles_match("ESTEE LAUDER COMPANIES INC", "Estée Lauder"))
        # Word order differs between the SEC name and the article.
        self.assertTrue(desc.titles_match("HORTON D R INC", "D.R. Horton"))
        self.assertTrue(desc.titles_match("DEERE & CO", "John Deere"))
        self.assertTrue(desc.titles_match("L3HARRIS TECHNOLOGIES INC", "L3Harris"))
        # Names that share no token with the article stay unmatched and
        # need a hand-verified override (ON -> Onsemi, ADP -> ADP).
        self.assertFalse(desc.titles_match("ON SEMICONDUCTOR CORP", "Onsemi"))
        self.assertFalse(desc.titles_match("AUTOMATIC DATA PROCESSING INC", "ADP"))
        # "Apple Inc." and "Apple" normalize identically, so the bare
        # title matches here too; the fruit article is kept out by the
        # SEARCH query (the full legal name), whose top hit is the
        # company article, not by this check.
        self.assertTrue(desc.titles_match("Apple Inc.", "Apple"))
        self.assertFalse(desc.titles_match("Ford Motor Company", "General Motors"))

    def test_defunct_guard(self):
        self.assertTrue(desc.is_defunct("British industrial conglomerate",
                                        "The General Electric Company (GEC) was a major British industrial conglomerate."))
        self.assertTrue(desc.is_defunct("defunct British company", "Something was a company."))
        self.assertFalse(desc.is_defunct("American multinational technology company",
                                         "Apple Inc. is an American multinational technology company."))
        self.assertFalse(desc.is_defunct("", "Nvidia Corporation is an American multinational technology company."))

    def test_cap_extract(self):
        short = "Apple Inc. is a company."
        self.assertEqual(desc.cap_extract(short), short)
        long_text = ("First sentence here. " + "Second sentence with more detail. " * 60)
        capped = desc.cap_extract(long_text)
        self.assertLessEqual(len(capped), 800)
        self.assertTrue(capped.endswith("."))
        self.assertLess(len(capped), len(long_text))


class TestResolve(unittest.TestCase):
    def test_verified_pairs(self):
        search = stub_search_factory({
            "NVIDIA CORP": ["Nvidia"],
            "Apple Inc.": ["Apple Inc."],
        })
        fetch = stub_fetch_factory(FAKE_SUMMARIES)
        entry, reason = desc.resolve("NVIDIA CORP", search=search, fetch=fetch)
        self.assertIsNotNone(entry)
        self.assertEqual(entry["title"], "Nvidia")
        self.assertEqual(entry["url"], "https://en.wikipedia.org/wiki/Nvidia")
        entry, _ = desc.resolve("Apple Inc.", search=search, fetch=fetch)
        self.assertEqual(entry["title"], "Apple Inc.")

    def test_defunct_british_gec_rejected(self):
        search = stub_search_factory({
            "GENERAL ELECTRIC CO": ["General Electric Company", "General Electric"],
        })
        fetch = stub_fetch_factory(FAKE_SUMMARIES)
        entry, reason = desc.resolve("GENERAL ELECTRIC CO", search=search, fetch=fetch)
        # The defunct GEC hit is skipped, not returned; the second hit
        # has no summary in the stub, so nothing matches.
        self.assertIsNone(entry)
        self.assertEqual(reason, "no search hit matched the company name")

    def test_defunct_first_hit_does_not_block_second(self):
        # W. R. Berkley: the top hit is the (late) founder, the second
        # hit is the company itself.
        search = stub_search_factory({
            "BERKLEY W R CORP": ["W. R. Berkley", "W. R. Berkley Corporation"],
        })
        fetch = stub_fetch_factory({
            "W. R. Berkley": {
                "type": "standard", "title": "W. R. Berkley",
                "description": "American billionaire businessman (1946–2026)",
                "extract": ("William Robert Berkley was an American business "
                            "executive who was the founder and chairman of "
                            "W. R. Berkley Corporation."),
                "content_urls": {"desktop": {"page": "https://en.wikipedia.org/wiki/W._R._Berkley"}},
            },
            "W. R. Berkley Corporation": {
                "type": "standard", "title": "W. R. Berkley Corporation",
                "description": "American insurance holding company",
                "extract": ("W. R. Berkley Corporation is an American insurance "
                            "holding company headquartered in Greenwich, Connecticut."),
                "content_urls": {"desktop": {"page": "https://en.wikipedia.org/wiki/W._R._Berkley_Corporation"}},
            },
        })
        entry, reason = desc.resolve("BERKLEY W R CORP", search=search, fetch=fetch)
        self.assertIsNotNone(entry)
        self.assertEqual(entry["title"], "W. R. Berkley Corporation")

    def test_no_matching_hit(self):
        search = stub_search_factory({"Zebra Technologies Corporation": ["Zebra (animal)"]})
        fetch = stub_fetch_factory(FAKE_SUMMARIES)
        entry, reason = desc.resolve("Zebra Technologies Corporation", search=search, fetch=fetch)
        self.assertIsNone(entry)
        self.assertIn("no search hit", reason)


class TestBuild(unittest.TestCase):
    def test_build_with_stubs(self):
        with tempfile.TemporaryDirectory() as tmp:
            fin = os.path.join(tmp, "financials")
            os.makedirs(fin)
            for sym, name in [("AAPL", "Apple Inc."), ("NVDA", "NVIDIA CORP"),
                              ("GE", "GENERAL ELECTRIC CO"), ("ZZZZ", "Zebra Technologies Corporation")]:
                with open(os.path.join(fin, sym + ".json"), "w", encoding="utf-8") as fh:
                    json.dump({"name": name}, fh)
            out_path = os.path.join(tmp, "out.json")
            search = stub_search_factory({
                "Apple Inc.": ["Apple Inc."],
                "NVIDIA CORP": ["Nvidia"],
                "GENERAL ELECTRIC CO": ["General Electric Company"],
                "Zebra Technologies Corporation": ["Zebra (animal)"],
            })
            fetch = stub_fetch_factory(FAKE_SUMMARIES)
            desc.FINANCIALS_DIR = fin
            desc.OUT_PATH = out_path
            out = desc.build(search=search, fetch=fetch, sleep=0)
            self.assertEqual(len(out["entries"]), 3)
            self.assertEqual(out["entries"]["AAPL"]["title"], "Apple Inc.")
            self.assertEqual(out["entries"]["NVDA"]["title"], "Nvidia")
            # GE resolves through the hand-verified override, not the
            # defunct British GEC article.
            self.assertEqual(out["entries"]["GE"]["title"], "GE Aerospace")
            self.assertEqual(len(out["unmatched"]), 1)
            self.assertEqual(out["unmatched"][0]["ticker"], "ZZZZ")
            self.assertTrue(os.path.exists(out_path))


if __name__ == "__main__":
    unittest.main()
