from enum import Enum, auto

class UserRole(Enum):
  USER = auto()
  ADMIN = auto()
  
class SubmissionStatus(str, Enum):
  PENDING = "PENDING"
  COMPILING = "COMPILING"
  RUNNING = "RUNNING"
  DONE = "DONE"
