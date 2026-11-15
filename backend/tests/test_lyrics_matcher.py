from app.services.lyrics.matcher import (
    calculate_match_score,
    duration_score,
    normalize_text,
    similarity_ratio,
    sort_candidates,
)


def test_normalize_text():
    assert normalize_text("Creep (feat. Someone)") == "creep"
    assert normalize_text("Radiohead feat. Thom Yorke") == "radiohead"
    assert normalize_text("Canción Épica [Remastered]") == "cancion epica"


def test_isrc_exact_match_yields_100():
    score = calculate_match_score(
        target_title="Different Title",
        target_artist="Different Artist",
        target_duration=120,
        target_isrc="GB-AYE-92-00070",
        cand_title="Something Else",
        cand_artist="Another",
        cand_duration=240,
        cand_isrc="gbaye9200070",
    )
    assert score == 100


def test_metadata_match_score():
    high_match = calculate_match_score(
        target_title="Creep",
        target_artist="Radiohead",
        target_duration=238.5,
        target_isrc=None,
        cand_title="Creep",
        cand_artist="Radiohead",
        cand_duration=239.0,
        cand_isrc=None,
    )
    assert high_match >= 95

    low_match = calculate_match_score(
        target_title="Creep",
        target_artist="Radiohead",
        target_duration=238.5,
        target_isrc=None,
        cand_title="Karma Police",
        cand_artist="Radiohead",
        cand_duration=260.0,
        cand_isrc=None,
    )
    assert low_match < 60


def test_sort_candidates_prioritizes_word_over_line_over_plain():
    items = [
        {"id": 1, "sync": "plain", "score": 100},
        {"id": 2, "sync": "line", "score": 90},
        {"id": 3, "sync": "word", "score": 80},
        {"id": 4, "sync": "line", "score": 99},
        {"id": 5, "sync": "word", "score": 95},
    ]
    sorted_items = sort_candidates(
        items,
        get_sync_type=lambda x: x["sync"],
        get_score=lambda x: x["score"],
    )
    ids = [x["id"] for x in sorted_items]
    # Word tier: 5 (score 95), 3 (score 80)
    # Line tier: 4 (score 99), 2 (score 90)
    # Plain tier: 1 (score 100)
    assert ids == [5, 3, 4, 2, 1]
