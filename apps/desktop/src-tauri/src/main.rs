//! 应用入口
//!
//! 在 Release 模式下隐藏 Windows 控制台窗口。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    viz_annotate_lib::run()
}
