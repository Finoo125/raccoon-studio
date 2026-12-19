"""RaccoonAudioNodes -- Raccoon Studio's voice nodes (VoxCPM2, Apache-2.0: see LICENSE-VoxCPM)."""

# ASCII only: this runs at import with stdout redirected to a logfile that can be cp1252 on Windows
# (see RaccoonVideoNodes/__init__.py).
from .voxcpm_nodes import NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS"]
