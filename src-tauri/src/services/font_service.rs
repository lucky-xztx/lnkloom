use std::{collections::BTreeMap, sync::OnceLock};

use crate::models::font::SystemFont;

static SYSTEM_FONTS: OnceLock<Vec<SystemFont>> = OnceLock::new();

fn collect_families<'a>(families: impl IntoIterator<Item = (&'a str, bool)>) -> Vec<SystemFont> {
    let mut by_name = BTreeMap::<String, SystemFont>::new();
    for (name, monospace) in families {
        let name = name.trim();
        if name.is_empty() || name.starts_with('.') || name.chars().any(char::is_control) {
            continue;
        }
        by_name
            .entry(name.to_lowercase())
            .and_modify(|family| family.monospace |= monospace)
            .or_insert_with(|| SystemFont {
                name: name.to_owned(),
                monospace,
            });
    }
    by_name.into_values().collect()
}

pub fn list_system_fonts() -> Vec<SystemFont> {
    SYSTEM_FONTS
        .get_or_init(|| {
            let mut database = fontdb::Database::new();
            database.load_system_fonts();
            collect_families(database.faces().flat_map(|face| {
                face.families
                    .iter()
                    .map(|(family, _)| (family.as_str(), face.monospaced))
            }))
        })
        .clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_private_names_and_merges_font_variants() {
        let fonts = collect_families([
            ("Zeta", false),
            (".Hidden", false),
            ("Alpha", false),
            ("alpha", true),
            (" ", false),
            ("微软雅黑", false),
            ("In\nvalid", false),
        ]);
        assert_eq!(
            fonts
                .iter()
                .map(|font| font.name.as_str())
                .collect::<Vec<_>>(),
            vec!["Alpha", "Zeta", "微软雅黑"]
        );
        assert!(fonts[0].monospace);
    }

    #[test]
    fn loaded_system_families_are_sorted_and_unique() {
        let fonts = list_system_fonts();
        assert!(fonts
            .windows(2)
            .all(|pair| pair[0].name.to_lowercase() < pair[1].name.to_lowercase()));
        assert!(fonts.iter().all(|font| !font.name.starts_with('.')));
        assert_eq!(list_system_fonts(), fonts);
    }
}
