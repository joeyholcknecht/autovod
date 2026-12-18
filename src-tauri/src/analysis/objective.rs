use super::{clock::SECONDS, landmarks::MAPS};

pub(super) fn map_name(strip: &[u8]) -> Option<&'static str> {
    let mut best = (0, None);
    let mut runner_up = 0;
    for (name, probes) in &MAPS {
        let hits = probes
            .iter()
            .filter(|&&(hi, lo)| {
                let offset = |i: usize| i / 192 * 1280 + i % 192;
                let dark = strip[offset(lo)];
                dark < 78 && strip[offset(hi)] > dark + 22
            })
            .count();
        if hits > best.0 {
            runner_up = best.0;
            best = (hits, Some(*name));
        } else {
            runner_up = runner_up.max(hits)
        }
    }
    if best.0 >= 24 && best.0 >= runner_up + 12 {
        best.1
    } else {
        None
    }
}

pub(super) fn countdown(p: &[u8]) -> Option<u8> {
    // Require the zero and colon to the left of the seconds. Contested hills hide the clock.
    let pixel = |x: usize, y: usize| p[y * 1280 + 480 + x] > 125;
    let zero = (78..93)
        .flat_map(|y| (158..169).map(move |x| (x, y)))
        .filter(|&(x, y)| pixel(x, y))
        .count();
    if !(23..=94).contains(&zero) || !(169..173).any(|x| pixel(x, 84) || pixel(x, 83)) {
        return None;
    }
    let mut rows = [0u32; 15];
    for (y, row) in rows.iter_mut().enumerate() {
        for x in 173..192 {
            *row = *row * 2 + u32::from(pixel(x, y + 78))
        }
    }
    let mut best = (u32::MAX, None);
    let mut second = u32::MAX;
    for (s, template) in SECONDS.iter().enumerate() {
        let error = template
            .iter()
            .zip(rows)
            .map(|(a, b)| (a ^ b).count_ones())
            .sum::<u32>();
        if error < best.0 {
            second = best.0;
            best = (error, Some(s as u8))
        } else {
            second = second.min(error)
        }
    }
    if best.0 <= 36 && second >= best.0 + 4 {
        best.1
    } else {
        None
    }
}

pub(super) fn is_contested(p: &[u8]) -> bool {
    // Contested Hardpoint HUD replaces 0:xx with centered `>> (!) <<` around x=160, y=76..93.
    let pixel = |x: usize, y: usize| p[y * 1280 + 480 + x];
    let count = |xs: std::ops::Range<usize>, ys: std::ops::Range<usize>, min: u8| {
        ys.map(|y| xs.clone().filter(|&x| pixel(x, y) > min).count())
            .sum::<usize>()
    };
    let bang_bar = count(159..162, 79..86, 100);
    let bang_gap = count(159..162, 86..87, 100);
    let bang_dot = count(159..162, 88..90, 120);
    let inner_dark = count(152..157, 79..90, 90) + count(163..168, 79..90, 90);
    let left_chev = count(132..139, 78..90, 125);
    let right_chev = count(181..188, 78..90, 125);
    let ring = count(169..173, 78..91, 125);
    bang_bar >= 10
        && bang_gap == 0
        && bang_dot >= 3
        && inner_dark <= 4
        && left_chev >= 12
        && right_chev >= 12
        && ring >= 12
}

pub(super) fn hill_owner(yuv: &[u8]) -> Option<&'static str> {
    // Expect full 1280x300 yuv420p frame (Y: 384_000, U: 96_000, V: 96_000).
    if yuv.len() < 1280 * 300 * 3 / 2 {
        return None;
    }
    let sample = |x0: usize, y0: usize, w: usize, h: usize| -> (f32, f32, f32) {
        let (mut sy, mut su, mut sv, mut n) = (0f32, 0f32, 0f32, 0f32);
        for y in y0..y0 + h {
            for x in x0..x0 + w {
                sy += yuv[y * 1280 + x] as f32;
                let uv = (y / 2) * 640 + (x / 2);
                su += yuv[1280 * 300 + uv] as f32 - 128.0;
                sv += yuv[1280 * 300 + 640 * 150 + uv] as f32 - 128.0;
                n += 1.0;
            }
        }
        (sy / n, su / n, sv / n)
    };
    let (cy, cu, cv) = sample(613, 79, 16, 12);
    let c_mag = (cu * cu + cv * cv).sqrt();
    if cy < 95.0 && c_mag < 16.0 {
        return Some("neutral");
    }
    let (_, lu, lv) = sample(498, 48, 24, 24);
    let (_, ru, rv) = sample(755, 48, 24, 24);
    let l_mag = (lu * lu + lv * lv).sqrt();
    let r_mag = (ru * ru + rv * rv).sqrt();

    if c_mag >= 18.0 {
        let l_dot = if l_mag >= 16.0 {
            (cu * lu + cv * lv) / (c_mag * l_mag)
        } else {
            -1.0
        };
        let r_dot = if r_mag >= 16.0 {
            (cu * ru + cv * rv) / (c_mag * r_mag)
        } else {
            -1.0
        };
        if l_dot > 0.5 && l_dot > r_dot + 0.25 {
            return Some("left");
        }
        if r_dot > 0.5 && r_dot > l_dot + 0.25 {
            return Some("right");
        }
        return None;
    }

    // Bright achromatic hill circle (e.g. white/silver team) when only one logo is achromatic.
    if cy >= 120.0 && c_mag < 16.0 {
        if l_mag < 16.0 && r_mag >= 20.0 {
            return Some("left");
        }
        if r_mag < 16.0 && l_mag >= 20.0 {
            return Some("right");
        }
    }
    None
}

pub(super) fn minimap_positions(
    yuv: &[u8],
    prev_map: Option<&[u8]>,
) -> (Vec<[u8; 2]>, Vec<[u8; 2]>) {
    if yuv.len() < 1280 * 300 * 3 / 2 {
        return (vec![], vec![]);
    }
    let logo_uv = |x0: usize, y0: usize| -> (f32, f32, f32) {
        let (mut su, mut sv, mut n) = (0f32, 0f32, 0f32);
        for y in y0..y0 + 24 {
            for x in x0..x0 + 24 {
                let uv = (y / 2) * 640 + (x / 2);
                su += yuv[1280 * 300 + uv] as f32 - 128.0;
                sv += yuv[1280 * 300 + 640 * 150 + uv] as f32 - 128.0;
                n += 1.0;
            }
        }
        let (u, v) = (su / n, sv / n);
        (u, v, (u * u + v * v).sqrt())
    };
    let (lu, lv, l_mag) = logo_uv(498, 48);
    let (ru, rv, r_mag) = logo_uv(755, 48);
    if l_mag < 18.0 && r_mag < 18.0 {
        return (vec![], vec![]);
    }
    let achromatic_side = if l_mag >= 18.0 && r_mag < 16.0 {
        Some("right")
    } else if r_mag >= 18.0 && l_mag < 16.0 {
        Some("left")
    } else {
        None
    };

    // Scan the 192x120 minimap (at x=0..192, y=180..300) in 4x4 blocks, avoiding outer 8px border.
    let mut left_pts: Vec<[u8; 2]> = vec![];
    let mut right_pts: Vec<[u8; 2]> = vec![];
    for by in (12..108).step_by(4) {
        for bx in (12..180).step_by(4) {
            let (mut sy, mut su, mut sv, mut sdiff, mut n) = (0f32, 0f32, 0f32, 0f32, 0f32);
            for dy in 0..4 {
                let y = 180 + by + dy;
                for dx in 0..4 {
                    let x = bx + dx;
                    let cur_y = yuv[y * 1280 + x] as f32;
                    sy += cur_y;
                    if let Some(pm) = prev_map {
                        sdiff += (cur_y - pm[(by + dy) * 192 + x] as f32).abs();
                    }
                    let uv = (y / 2) * 640 + (x / 2);
                    su += yuv[1280 * 300 + uv] as f32 - 128.0;
                    sv += yuv[1280 * 300 + 640 * 150 + uv] as f32 - 128.0;
                    n += 1.0;
                }
            }
            let (my, mu, mv, mdiff) = (sy / n, su / n, sv / n, sdiff / n);
            let mag = (mu * mu + mv * mv).sqrt();
            let nx = ((bx + 2) * 100 / 192) as u8;
            let ny = ((by + 2) * 100 / 120) as u8;

            if my >= 55.0 && mag >= 24.0 {
                let l_dot = if l_mag >= 18.0 {
                    (mu * lu + mv * lv) / (mag * l_mag)
                } else {
                    -1.0
                };
                let r_dot = if r_mag >= 18.0 {
                    (mu * ru + mv * rv) / (mag * r_mag)
                } else {
                    -1.0
                };
                if l_dot > 0.65 && l_dot > r_dot + 0.25 {
                    if !left_pts
                        .iter()
                        .any(|p| p[0].abs_diff(nx) <= 6 && p[1].abs_diff(ny) <= 8)
                        && left_pts.len() < 5
                    {
                        left_pts.push([nx, ny]);
                    }
                    continue;
                }
                if r_dot > 0.65 && r_dot > l_dot + 0.25 {
                    if !right_pts
                        .iter()
                        .any(|p| p[0].abs_diff(nx) <= 6 && p[1].abs_diff(ny) <= 8)
                        && right_pts.len() < 5
                    {
                        right_pts.push([nx, ny]);
                    }
                    continue;
                }
            }

            // Moving bright achromatic marker when only one team is achromatic.
            if let Some(side) = achromatic_side {
                if prev_map.is_some() && my >= 115.0 && mag < 16.0 && mdiff >= 18.0 {
                    let target = if side == "left" {
                        &mut left_pts
                    } else {
                        &mut right_pts
                    };
                    if !target
                        .iter()
                        .any(|p| p[0].abs_diff(nx) <= 6 && p[1].abs_diff(ny) <= 8)
                        && target.len() < 5
                    {
                        target.push([nx, ny]);
                    }
                }
            }
        }
    }
    (left_pts, right_pts)
}

pub(super) fn logo_colors(yuv: &[u8]) -> Option<[u8; 4]> {
    if yuv.len() < 1280 * 300 * 3 / 2 {
        return None;
    }
    let sample_uv = |x0: usize, y0: usize| -> (u8, u8) {
        let (mut su, mut sv, mut n) = (0u32, 0u32, 0u32);
        for y in y0..y0 + 24 {
            for x in x0..x0 + 24 {
                let uv = (y / 2) * 640 + (x / 2);
                su += yuv[1280 * 300 + uv] as u32;
                sv += yuv[1280 * 300 + 640 * 150 + uv] as u32;
                n += 1;
            }
        }
        ((su / n) as u8, (sv / n) as u8)
    };
    let (lu, lv) = sample_uv(498, 48);
    let (ru, rv) = sample_uv(755, 48);
    Some([lu, lv, ru, rv])
}

pub(super) fn roster_alive(y_plane: &[u8]) -> (u8, u8) {
    let count = |x0: usize, x1: usize, y0: usize, y1: usize, min: u8| -> usize {
        (y0..y1)
            .map(|y| (x0..x1).filter(|&x| y_plane[y * 1280 + x] > min).count())
            .sum()
    };
    let scan_side = |icon_x: usize, bg_x: usize| -> u8 {
        let mut mask = 0u8;
        for (i, &ry) in [67usize, 88, 109, 130].iter().enumerate() {
            let icon = count(icon_x, icon_x + 22, ry, ry + 17, 140);
            let bg = count(bg_x, bg_x + 6, ry, ry + 17, 140);
            let dead = (75..=235).contains(&icon) && bg <= 8;
            if !dead {
                mask |= 1 << i;
            }
        }
        mask
    };
    (scan_side(30, 54), scan_side(846, 870))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn blank_and_conflicting_minimaps_are_unknown() {
        let mut strip = vec![0; 1280 * 120];
        assert_eq!(map_name(&strip), None);
        for &(a, _) in &MAPS[0].1 {
            strip[a / 192 * 1280 + a % 192] = 200
        }
        assert_eq!(map_name(&strip), Some("Lotus"));
        for &(a, _) in &MAPS[1].1 {
            strip[a / 192 * 1280 + a % 192] = 200
        }
        assert_eq!(map_name(&strip), None)
    }
    #[test]
    fn countdown_needs_prefix_and_distinguishes_all_seconds() {
        let mut p = vec![0; 1280 * 180];
        assert_eq!(countdown(&p), None);
        for y in 78..93 {
            for x in 159..162 {
                p[y * 1280 + 480 + x] = 200
            }
        }
        p[84 * 1280 + 480 + 170] = 200;
        for (s, rows) in SECONDS.iter().enumerate() {
            for (r, row) in rows.iter().enumerate() {
                for col in 0..19 {
                    p[(78 + r) * 1280 + 480 + 173 + col] =
                        if row & (1 << (18 - col)) != 0 { 255 } else { 0 }
                }
            }
            assert_eq!(countdown(&p), Some(s as u8))
        }
    }
    #[test]
    fn contested_requires_chevrons_and_exclamation() {
        let mut p = vec![0; 1280 * 180];
        assert!(!is_contested(&p));
        for y in 79..86 {
            for x in 159..161 {
                p[y * 1280 + 480 + x] = 200;
            }
        }
        for y in 88..90 {
            for x in 159..161 {
                p[y * 1280 + 480 + x] = 220;
            }
        }
        for y in 78..90 {
            p[y * 1280 + 480 + 135] = 220;
            p[y * 1280 + 480 + 136] = 220;
            p[y * 1280 + 480 + 184] = 220;
            p[y * 1280 + 480 + 185] = 220;
            p[y * 1280 + 480 + 170] = 220;
        }
        assert!(is_contested(&p));
    }
    #[test]
    fn hill_owner_matches_chroma_and_neutral() {
        let mut yuv = vec![128u8; 1280 * 300 * 3 / 2];
        // Neutral dark circle
        for y in 79..91 {
            for x in 613..629 {
                yuv[y * 1280 + x] = 70;
            }
        }
        assert_eq!(hill_owner(&yuv), Some("neutral"));
        // Left logo pink (U=170, V=176), Right logo neutral (U=134, V=133)
        for y in 48..72 {
            for x in 498..522 {
                let uv = (y / 2) * 640 + (x / 2);
                yuv[1280 * 300 + uv] = 170;
                yuv[1280 * 300 + 640 * 150 + uv] = 176;
            }
        }
        for y in 79..91 {
            for x in 613..629 {
                yuv[y * 1280 + x] = 120;
                let uv = (y / 2) * 640 + (x / 2);
                yuv[1280 * 300 + uv] = 188;
                yuv[1280 * 300 + 640 * 150 + uv] = 198;
            }
        }
        assert_eq!(hill_owner(&yuv), Some("left"));
        // Bright achromatic circle matches right when right is achromatic and left is chromatic
        for y in 79..91 {
            for x in 613..629 {
                yuv[y * 1280 + x] = 172;
                let uv = (y / 2) * 640 + (x / 2);
                yuv[1280 * 300 + uv] = 128;
                yuv[1280 * 300 + 640 * 150 + uv] = 128;
            }
        }
        assert_eq!(hill_owner(&yuv), Some("right"));
    }
    #[test]
    fn minimap_positions_extracts_chromatic_clusters() {
        let mut yuv = vec![128u8; 1280 * 300 * 3 / 2];
        // Left logo pink (U=170, V=176)
        for y in 48..72 {
            for x in 498..522 {
                let uv = (y / 2) * 640 + (x / 2);
                yuv[1280 * 300 + uv] = 170;
                yuv[1280 * 300 + 640 * 150 + uv] = 176;
            }
        }
        // Place a pink marker on the minimap at x=80..88, y=220..228
        for y in 220..228 {
            for x in 80..88 {
                yuv[y * 1280 + x] = 150;
                let uv = (y / 2) * 640 + (x / 2);
                yuv[1280 * 300 + uv] = 175;
                yuv[1280 * 300 + 640 * 150 + uv] = 180;
            }
        }
        let (pl, pr) = minimap_positions(&yuv, None);
        assert_eq!(pl.len(), 1);
        assert!(pr.is_empty());
        assert!((35..=50).contains(&pl[0][0]) && (30..=45).contains(&pl[0][1]));
        assert_eq!(logo_colors(&yuv), Some([170, 176, 128, 128]));

        // Moving bright achromatic marker on right side
        let prev = vec![128u8; 192 * 120];
        for y in 240..248 {
            for x in 120..128 {
                yuv[y * 1280 + x] = 200;
            }
        }
        let (pl2, pr2) = minimap_positions(&yuv, Some(&prev));
        assert_eq!(pl2.len(), 1);
        assert_eq!(pr2.len(), 1);
    }
    #[test]
    fn roster_alive_distinguishes_skull_from_spectated_row() {
        let mut y = vec![0u8; 1280 * 180];
        // The background just outside the right roster can be bright.
        for ry in 65..150 {
            y[ry * 1280 + 838..ry * 1280 + 844].fill(240);
        }
        assert_eq!(roster_alive(&y), (15, 15));
        for ry in 90..101 {
            y[ry * 1280 + 34..ry * 1280 + 46].fill(220);
        }
        // Spectated white bar spans both the icon and its neighboring cell.
        for ry in 109..126 {
            y[ry * 1280 + 30..ry * 1280 + 70].fill(240);
        }
        for ry in 69..80 {
            y[ry * 1280 + 850..ry * 1280 + 862].fill(220);
        }
        let (al, ar) = roster_alive(&y);
        assert_eq!(al, 0b1101);
        assert_eq!(ar, 0b1110);
    }
}
