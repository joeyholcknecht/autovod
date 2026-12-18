#[path = "../src/analysis.rs"]
mod analysis;
fn main() {
    let args: Vec<_> = std::env::args().collect();
    let start = std::time::Instant::now();
    let result = analysis::scan(
        std::path::Path::new("bin"),
        std::path::Path::new(&args[1]),
        args[2].parse().unwrap(),
        4,
        args.get(3).is_some_and(|s| s == "fast"),
        None,
        |_| true,
    )
    .unwrap();
    eprintln!("{:?} for {} intervals", start.elapsed(), result.len());
    println!("{}", serde_json::to_string(&result).unwrap());
}
